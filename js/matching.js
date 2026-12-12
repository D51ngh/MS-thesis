// Exact minimum-weight perfect matching for the Surface Code Lab decoder.
// Small problems (k <= 12 nodes) use dynamic programming over subsets; larger ones use
// Edmonds' blossom algorithm (maximum-weight matching with maximum cardinality, O(n^3)),
// written for this lab following the primal-dual method described by Galil (1986).
// Weights are integers, so the result is exact.
(function (root) {
  'use strict';

  // Maximum-weight matching. edges: [[i, j, w], ...] with integer w. maxCard: prefer
  // maximum cardinality. Returns mate[] (-1 = unmatched).
  function maxWeightMatching(edges, maxCard) {
    const nedge = edges.length;
    let nvertex = 0;
    for (const [i, j] of edges) nvertex = Math.max(nvertex, i + 1, j + 1);
    if (!nedge) return Array(nvertex).fill(-1);
    let maxw = 0;
    for (const e of edges) maxw = Math.max(maxw, e[2]);
    const endpoint = new Array(2 * nedge);
    for (let k = 0; k < nedge; k++) { endpoint[2 * k] = edges[k][0]; endpoint[2 * k + 1] = edges[k][1]; }
    const neighbend = Array.from({ length: nvertex }, () => []);
    for (let k = 0; k < nedge; k++) { const [i, j] = edges[k]; neighbend[i].push(2 * k + 1); neighbend[j].push(2 * k); }
    const mate = new Array(nvertex).fill(-1);
    const label = new Array(2 * nvertex).fill(0);
    const labelend = new Array(2 * nvertex).fill(-1);
    const inblossom = Array.from({ length: nvertex }, (_, v) => v);
    const blossomparent = new Array(2 * nvertex).fill(-1);
    const blossomchilds = new Array(2 * nvertex).fill(null);
    const blossombase = new Array(2 * nvertex);
    for (let v = 0; v < nvertex; v++) blossombase[v] = v;
    for (let v = nvertex; v < 2 * nvertex; v++) blossombase[v] = -1;
    const blossomendps = new Array(2 * nvertex).fill(null);
    const bestedge = new Array(2 * nvertex).fill(-1);
    const blossombestedges = new Array(2 * nvertex).fill(null);
    const unusedblossoms = [];
    for (let b = nvertex; b < 2 * nvertex; b++) unusedblossoms.push(b);
    const dualvar = new Array(2 * nvertex);
    for (let v = 0; v < nvertex; v++) dualvar[v] = maxw;
    for (let v = nvertex; v < 2 * nvertex; v++) dualvar[v] = 0;
    const allowedge = new Array(nedge).fill(false);
    let queue = [];

    const slack = k => { const [i, j, w] = edges[k]; return dualvar[i] + dualvar[j] - 2 * w; };

    function blossomLeaves(b, out) {
      if (b < nvertex) out.push(b);
      else for (const t of blossomchilds[b]) { if (t < nvertex) out.push(t); else blossomLeaves(t, out); }
      return out;
    }

    function assignLabel(w, t, p) {
      const b = inblossom[w];
      label[w] = label[b] = t;
      labelend[w] = labelend[b] = p;
      bestedge[w] = bestedge[b] = -1;
      if (t === 1) {
        for (const v of blossomLeaves(b, [])) queue.push(v);
      } else if (t === 2) {
        const base = blossombase[b];
        assignLabel(endpoint[mate[base]], 1, mate[base] ^ 1);
      }
    }

    // Trace back from v and w to find a new blossom base, or -1 for an augmenting path.
    function scanBlossom(v, w) {
      const path = [];
      let base = -1;
      while (v !== -1 || w !== -1) {
        let b = inblossom[v];
        if (label[b] & 4) { base = blossombase[b]; break; }
        path.push(b);
        label[b] = 5;
        if (labelend[b] === -1) v = -1;
        else {
          v = endpoint[labelend[b]];
          b = inblossom[v];
          v = endpoint[labelend[b]];
        }
        if (w !== -1) { const t = v; v = w; w = t; }
      }
      for (const b of path) label[b] = 1;
      return base;
    }

    function addBlossom(base, k) {
      let v = edges[k][0], w = edges[k][1];
      const bb = inblossom[base];
      let bv = inblossom[v], bw = inblossom[w];
      const b = unusedblossoms.pop();
      blossombase[b] = base;
      blossomparent[b] = -1;
      blossomparent[bb] = b;
      const path = [], endps = [];
      blossomchilds[b] = path; blossomendps[b] = endps;
      while (bv !== bb) {
        blossomparent[bv] = b;
        path.push(bv);
        endps.push(labelend[bv]);
        v = endpoint[labelend[bv]];
        bv = inblossom[v];
      }
      path.push(bb);
      path.reverse(); endps.reverse();
      endps.push(2 * k);
      while (bw !== bb) {
        blossomparent[bw] = b;
        path.push(bw);
        endps.push(labelend[bw] ^ 1);
        w = endpoint[labelend[bw]];
        bw = inblossom[w];
      }
      label[b] = 1;
      labelend[b] = labelend[bb];
      dualvar[b] = 0;
      for (const v2 of blossomLeaves(b, [])) {
        if (label[inblossom[v2]] === 2) queue.push(v2);
        inblossom[v2] = b;
      }
      const bestedgeto = new Array(2 * nvertex).fill(-1);
      for (const c of path) {
        let nblists;
        if (blossombestedges[c] === null) {
          nblists = blossomLeaves(c, []).map(u => neighbend[u].map(p => p >> 1));
        } else nblists = [blossombestedges[c]];
        for (const nblist of nblists) for (const kk of nblist) {
          let i = edges[kk][0], j = edges[kk][1];
          if (inblossom[j] === b) { const t = i; i = j; j = t; }
          const bj = inblossom[j];
          if (bj !== b && label[bj] === 1 && (bestedgeto[bj] === -1 || slack(kk) < slack(bestedgeto[bj]))) bestedgeto[bj] = kk;
        }
        blossombestedges[c] = null;
        bestedge[c] = -1;
      }
      blossombestedges[b] = bestedgeto.filter(kk => kk !== -1);
      bestedge[b] = -1;
      for (const kk of blossombestedges[b]) if (bestedge[b] === -1 || slack(kk) < slack(bestedge[b])) bestedge[b] = kk;
    }

    function expandBlossom(b, endstage) {
      for (const s of blossomchilds[b]) {
        blossomparent[s] = -1;
        if (s < nvertex) inblossom[s] = s;
        else if (endstage && dualvar[s] === 0) expandBlossom(s, endstage);
        else for (const v of blossomLeaves(s, [])) inblossom[v] = s;
      }
      if (!endstage && label[b] === 2) {
        const entrychild = inblossom[endpoint[labelend[b] ^ 1]];
        const childs = blossomchilds[b], endps = blossomendps[b], L = childs.length;
        let j = childs.indexOf(entrychild), jstep, endptrick;
        if (j & 1) { j -= L; jstep = 1; endptrick = 0; } else { jstep = -1; endptrick = 1; }
        const at = (arr, idx) => arr[((idx % L) + L) % L];
        let p = labelend[b];
        while (j !== 0) {
          label[endpoint[p ^ 1]] = 0;
          label[endpoint[at(endps, j - endptrick) ^ endptrick ^ 1]] = 0;
          assignLabel(endpoint[p ^ 1], 2, p);
          allowedge[at(endps, j - endptrick) >> 1] = true;
          j += jstep;
          p = at(endps, j - endptrick) ^ endptrick;
          allowedge[p >> 1] = true;
          j += jstep;
        }
        const bv = at(childs, j);
        label[endpoint[p ^ 1]] = label[bv] = 2;
        labelend[endpoint[p ^ 1]] = labelend[bv] = p;
        bestedge[bv] = -1;
        j += jstep;
        while (at(childs, j) !== entrychild) {
          const bv2 = at(childs, j);
          if (label[bv2] === 1) { j += jstep; continue; }
          let found = -1;
          for (const v of blossomLeaves(bv2, [])) if (label[v] !== 0) { found = v; break; }
          if (found !== -1) {
            label[found] = 0;
            label[endpoint[mate[blossombase[bv2]]]] = 0;
            assignLabel(found, 2, labelend[found]);
          }
          j += jstep;
        }
      }
      label[b] = labelend[b] = -1;
      blossomchilds[b] = blossomendps[b] = null;
      blossombase[b] = -1;
      blossombestedges[b] = null;
      bestedge[b] = -1;
      unusedblossoms.push(b);
    }

    function augmentBlossom(b, v) {
      let t = v;
      while (blossomparent[t] !== b) t = blossomparent[t];
      if (t >= nvertex) augmentBlossom(t, v);
      const childs = blossomchilds[b], endps = blossomendps[b], L = childs.length;
      const at = (arr, idx) => arr[((idx % L) + L) % L];
      const i = childs.indexOf(t);
      let j = i, jstep, endptrick;
      if (i & 1) { j -= L; jstep = 1; endptrick = 0; } else { jstep = -1; endptrick = 1; }
      while (j !== 0) {
        j += jstep;
        let tt = at(childs, j);
        const p = at(endps, j - endptrick) ^ endptrick;
        if (tt >= nvertex) augmentBlossom(tt, endpoint[p]);
        j += jstep;
        tt = at(childs, j);
        if (tt >= nvertex) augmentBlossom(tt, endpoint[p ^ 1]);
        mate[endpoint[p]] = p ^ 1;
        mate[endpoint[p ^ 1]] = p;
      }
      // Rotate so the new base is first.
      const ii = ((i % L) + L) % L;
      blossomchilds[b] = childs.slice(ii).concat(childs.slice(0, ii));
      blossomendps[b] = endps.slice(ii).concat(endps.slice(0, ii));
      blossombase[b] = blossombase[blossomchilds[b][0]];
    }

    function augmentMatching(k) {
      const [v0, w0] = edges[k];
      for (const [s0, p0] of [[v0, 2 * k + 1], [w0, 2 * k]]) {
        let s = s0, p = p0;
        while (true) {
          const bs = inblossom[s];
          if (bs >= nvertex) augmentBlossom(bs, s);
          mate[s] = p;
          if (labelend[bs] === -1) break;
          const t = endpoint[labelend[bs]], bt = inblossom[t];
          s = endpoint[labelend[bt]];
          const j = endpoint[labelend[bt] ^ 1];
          if (bt >= nvertex) augmentBlossom(bt, j);
          mate[j] = labelend[bt];
          p = labelend[bt] ^ 1;
        }
      }
    }

    for (let stage = 0; stage < nvertex; stage++) {
      label.fill(0);
      bestedge.fill(-1);
      for (let b = nvertex; b < 2 * nvertex; b++) blossombestedges[b] = null;
      allowedge.fill(false);
      queue = [];
      for (let v = 0; v < nvertex; v++) if (mate[v] === -1 && label[inblossom[v]] === 0) assignLabel(v, 1, -1);
      let augmented = false;
      while (true) {
        while (queue.length && !augmented) {
          const v = queue.pop();
          for (const p of neighbend[v]) {
            const k = p >> 1, w = endpoint[p];
            if (inblossom[v] === inblossom[w]) continue;
            let kslack = 0;
            if (!allowedge[k]) { kslack = slack(k); if (kslack <= 0) allowedge[k] = true; }
            if (allowedge[k]) {
              if (label[inblossom[w]] === 0) assignLabel(w, 2, p ^ 1);
              else if (label[inblossom[w]] === 1) {
                const base = scanBlossom(v, w);
                if (base >= 0) addBlossom(base, k);
                else { augmentMatching(k); augmented = true; break; }
              } else if (label[w] === 0) { label[w] = 2; labelend[w] = p ^ 1; }
            } else if (label[inblossom[w]] === 1) {
              const b = inblossom[v];
              if (bestedge[b] === -1 || kslack < slack(bestedge[b])) bestedge[b] = k;
            } else if (label[w] === 0) {
              if (bestedge[w] === -1 || kslack < slack(bestedge[w])) bestedge[w] = k;
            }
          }
        }
        if (augmented) break;
        let deltatype = -1, delta = 0, deltaedge = -1, deltablossom = -1;
        if (!maxCard) { deltatype = 1; delta = Math.min(...dualvar.slice(0, nvertex)); }
        for (let v = 0; v < nvertex; v++) {
          if (label[inblossom[v]] === 0 && bestedge[v] !== -1) {
            const d = slack(bestedge[v]);
            if (deltatype === -1 || d < delta) { delta = d; deltatype = 2; deltaedge = bestedge[v]; }
          }
        }
        for (let b = 0; b < 2 * nvertex; b++) {
          if (blossomparent[b] === -1 && label[b] === 1 && bestedge[b] !== -1) {
            const d = slack(bestedge[b]) / 2;
            if (deltatype === -1 || d < delta) { delta = d; deltatype = 3; deltaedge = bestedge[b]; }
          }
        }
        for (let b = nvertex; b < 2 * nvertex; b++) {
          if (blossombase[b] >= 0 && blossomparent[b] === -1 && label[b] === 2 && (deltatype === -1 || dualvar[b] < delta)) {
            delta = dualvar[b]; deltatype = 4; deltablossom = b;
          }
        }
        if (deltatype === -1) { deltatype = 1; delta = Math.max(0, Math.min(...dualvar.slice(0, nvertex))); }
        for (let v = 0; v < nvertex; v++) {
          const lb = label[inblossom[v]];
          if (lb === 1) dualvar[v] -= delta; else if (lb === 2) dualvar[v] += delta;
        }
        for (let b = nvertex; b < 2 * nvertex; b++) {
          if (blossombase[b] >= 0 && blossomparent[b] === -1) {
            if (label[b] === 1) dualvar[b] += delta; else if (label[b] === 2) dualvar[b] -= delta;
          }
        }
        if (deltatype === 1) break;
        else if (deltatype === 2) {
          allowedge[deltaedge] = true;
          let i = edges[deltaedge][0];
          if (label[inblossom[i]] === 0) i = edges[deltaedge][1];
          queue.push(i);
        } else if (deltatype === 3) {
          allowedge[deltaedge] = true;
          queue.push(edges[deltaedge][0]);
        } else if (deltatype === 4) expandBlossom(deltablossom, false);
      }
      if (!augmented) break;
      for (let b = nvertex; b < 2 * nvertex; b++) {
        if (blossomparent[b] === -1 && blossombase[b] >= 0 && label[b] === 1 && dualvar[b] === 0) expandBlossom(b, true);
      }
    }
    for (let v = 0; v < nvertex; v++) if (mate[v] >= 0) mate[v] = endpoint[mate[v]];
    return mate;
  }

  // Minimum-cost perfect matching on k nodes (k even) with an integer cost matrix c[i][j].
  // Returns mate[] with mate[mate[i]] === i.
  function dpMinMatch(k, c) {
    const n = 1 << k, cost = new Float64Array(n).fill(Infinity), from = new Int32Array(n), pj = new Int8Array(n), pi = new Int8Array(n);
    cost[0] = 0;
    for (let m = 0; m < n - 1; m++) {
      if (cost[m] === Infinity) continue;
      let i = 0; while ((m >> i) & 1) i++;
      const ci = c[i];
      for (let j = i + 1; j < k; j++) {
        if ((m >> j) & 1) continue;
        const m2 = m | (1 << i) | (1 << j), v = cost[m] + ci[j];
        if (v < cost[m2]) { cost[m2] = v; from[m2] = m; pi[m2] = i; pj[m2] = j; }
      }
    }
    const mate = new Array(k).fill(-1);
    for (let m = n - 1; m; m = from[m]) { mate[pi[m]] = pj[m]; mate[pj[m]] = pi[m]; }
    return mate;
  }
  function minCostPerfectMatching(k, c) {
    if (k === 0) return [];
    if (k <= 12) return dpMinMatch(k, c);
    let big = 1;
    for (let i = 0; i < k; i++) for (let j = i + 1; j < k; j++) big = Math.max(big, c[i][j] + 1);
    const edges = [];
    for (let i = 0; i < k; i++) for (let j = i + 1; j < k; j++) edges.push([i, j, big - c[i][j]]);
    return maxWeightMatching(edges, true);
  }

  const api = { maxWeightMatching, minCostPerfectMatching, dpMinMatch };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SLMATCH = api;
})(typeof window !== 'undefined' ? window : this);

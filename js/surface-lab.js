// Surface Code Lab.
// Rotated surface code of distance d (3 or 5). Data qubits sit on a d × d grid and are drawn as Bloch spheres.
// The user chooses which data qubits receive phase noise (one, several or all), with the same noise model
// as the single-stabilizer lab (lab.html): δω(t) → θ = ∫δω dt → Z error with P = sin²(θ/2) at readout.
// X stabilizers detect the resulting Z errors; Z stabilizers are drawn but stay quiet (phase noise only).
(() => {
  const $ = SIM.$, T_ = SIM.t;
  const NR = 8;
  let D = 3, L = null, sel = [];

  // ---------------- lattice ----------------
  function buildLattice(d) {
    const idx = (r, c) => r * d + c, inb = (r, c) => r >= 0 && c >= 0 && r < d && c < d;
    const anc = [];
    for (let r = -1; r < d; r++) for (let c = -1; c < d; c++) {
      const type = (((r + c) % 2) + 2) % 2 === 0 ? 'X' : 'Z';
      const interior = r >= 0 && c >= 0 && r < d - 1 && c < d - 1;
      const top = r === -1 && c >= 0 && c < d - 1, bot = r === d - 1 && c >= 0 && c < d - 1;
      const left = c === -1 && r >= 0 && r < d - 1, right = c === d - 1 && r >= 0 && r < d - 1;
      if (!(interior || ((top || bot) && type === 'X') || ((left || right) && type === 'Z'))) continue;
      const corner = [[r, c], [r, c + 1], [r + 1, c], [r + 1, c + 1]];      // NW NE SW SE
      const order = type === 'X' ? [0, 1, 2, 3] : [0, 2, 1, 3];            // Z-shape for X checks, N-shape for Z checks
      const steps = order.map(k => inb(...corner[k]) ? idx(...corner[k]) : -1);
      anc.push({ type, r, c, steps, qs: steps.filter(q => q >= 0), side: top ? 'top' : bot ? 'bot' : left ? 'left' : right ? 'right' : null });
    }
    const X = anc.filter(a => a.type === 'X'), Z = anc.filter(a => a.type === 'Z');
    X.forEach((a, i) => a.name = 'X' + (i + 1)); Z.forEach((a, i) => a.name = 'Z' + (i + 1));
    // Each data qubit is sampled at the end of the last CNOT layer that couples it to an X check.
    const sampleStep = Array(d * d).fill(-1), xOf = Array.from({ length: d * d }, () => []);
    X.forEach((a, i) => a.steps.forEach((q, k) => { if (q >= 0) { sampleStep[q] = Math.max(sampleStep[q], k); xOf[q].push(i); } }));
    // ---- MWPM decoding graph for Z errors ----
    // Nodes: the X checks plus one boundary node B. Each data qubit is an edge: between the two X checks
    // that contain it, or between its single X check and the boundary (left and right edges of the lattice).
    const nx = X.length, B = nx, adj = Array.from({ length: nx + 1 }, () => []);
    for (let q = 0; q < d * d; q++) {
      const xs = xOf[q];
      if (xs.length === 2) { adj[xs[0]].push([xs[1], q]); adj[xs[1]].push([xs[0], q]); }
      else if (xs.length === 1) { adj[xs[0]].push([B, q]); adj[B].push([xs[0], q]); }
    }
    // Shortest paths (unit weights) from every X check; paths never pass through the boundary node.
    const dist = [], path = [];
    for (let s0 = 0; s0 < nx; s0++) {
      const dd = Array(nx + 1).fill(Infinity), par = Array(nx + 1).fill(null), qu = [s0];
      dd[s0] = 0;
      while (qu.length) {
        const u = qu.shift(); if (u === B) continue;
        for (const [v, q] of adj[u]) if (dd[v] === Infinity) { dd[v] = dd[u] + 1; par[v] = [u, q]; qu.push(v); }
      }
      dist[s0] = dd; path[s0] = [];
      for (let t = 0; t <= nx; t++) {
        const nodes = [t], qs = []; let v = t;
        while (v !== s0 && par[v]) { qs.unshift(par[v][1]); v = par[v][0]; nodes.unshift(v); }
        path[s0][t] = { nodes, qs };
      }
    }
    // Logical X operator: X on the left column. A leftover Z chain with odd overlap flips the logical qubit.
    const logQ = Array.from({ length: d }, (_, r) => r * d);
    return { d, anc, X, Z, sampleStep, xOf, B, dist, path, logQ, rc: q => [Math.floor(q / d), q % d] };
  }

  // Geometry for drawing.
  function geom(d) {
    const S = d === 3 ? 120 : 84, R = d === 3 ? 30 : 21, m = S * 0.72;
    const W = (d - 1) * S + 2 * m, H = W + 26;
    const pos = q => [m + (q % d) * S, m + Math.floor(q / d) * S];
    const center = a => {
      const pts = a.qs.map(pos), cx = pts.reduce((s, p) => s + p[0], 0) / pts.length, cy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
      const o = S * 0.3;
      return a.side === 'top' ? [cx, cy - o] : a.side === 'bot' ? [cx, cy + o] : a.side === 'left' ? [cx - o, cy] : a.side === 'right' ? [cx + o, cy] : [cx, cy];
    };
    const shape = a => {
      const P = a.qs.map(pos);
      if (a.qs.length === 4) return `M${P[0]} L${P[1]} L${P[3]} L${P[2]} Z`.replace(/,/g, ' ');
      // P is ordered by CNOT layer; sort so the arc bulges outward.
      const [p1, p2] = a.side === 'top' || a.side === 'bot' ? [...P].sort((u, v) => u[0] - v[0]) : [...P].sort((u, v) => u[1] - v[1]);
      const sweep = a.side === 'top' || a.side === 'right' ? 1 : 0, rr = S / 2;
      return `M${p1[0]} ${p1[1]} A${rr} ${rr} 0 0 ${sweep} ${p2[0]} ${p2[1]} Z`;
    };
    return { S, R, m, W, H, pos, center, shape };
  }

  // ---------------- parameters ----------------
  const ids = {
    tn: 'sl-tn', dur: 'sl-dur', td: 'sl-td', f: 'sl-f', type: 'sl-type', tc: 'sl-tc', corr: 'sl-corr',
    prop: 'sl-prop', hop: 'sl-hop', keep: 'sl-keep', maxh: 'sl-maxh',
    reset: 'sl-reset', h: 'sl-h', cnot: 'sl-cnot', ro: 'sl-ro', delay: 'sl-delay', T: 'sl-T', speed: 'sl-speed'
  };
  const units = { tn: ' ns', dur: ' ns', tc: ' ns', hop: ' ns', reset: ' ns', h: ' ns', cnot: ' ns', ro: ' ns', delay: ' ns', T: ' ns', speed: ' ns/s' };

  function P() {
    const v = k => $(ids[k]).type === 'checkbox' ? $(ids[k]).checked : $(ids[k]).value;
    const p = {
      d: D, tn: +v('tn'), dur: +v('dur'), td: +v('td'), fMHz: +v('f'), type: v('type'), tc: +v('tc'), corr: v('corr'),
      prop: v('prop'), hop: +v('hop'), keep: +v('keep'), maxh: +v('maxh'),
      reset: +v('reset'), h: +v('h'), cnot: +v('cnot'), ro: +v('ro'), delay: +v('delay'), Tset: +v('T')
    };
    p.A = 2 * Math.PI * p.fMHz * 1e-3;            // rad/ns
    p.noDecay = p.td >= 20000;
    let t = 0; const s = {};
    s.reset = [t, t += p.reset]; s.h1 = [t, t += p.h];
    s.cnot = [0, 1, 2, 3].map(() => [t, t += p.cnot]);
    s.h2 = [t, t += p.h]; s.ro = [t, t += p.ro];
    s.meas = t; s.res = t + p.delay; s.min = t;
    p.T = Math.max(p.Tset, s.min);
    p.s = s;
    p.N = NR * p.T + Math.max(0, s.res - p.T) + 1;
    // Hops from the nearest chosen qubit (Manhattan distance on the grid).
    const nq = D * D, src = [];
    for (let q = 0; q < nq; q++) if (sel[q]) src.push(L.rc(q));
    p.hq = Array(nq).fill(Infinity);
    for (let q = 0; q < nq; q++) {
      if (sel[q]) { p.hq[q] = 0; continue; }
      if (!p.prop || !src.length) continue;
      const [r, c] = L.rc(q), h = Math.min(...src.map(([a, b]) => Math.abs(a - r) + Math.abs(b - c)));
      if (h <= p.maxh) p.hq[q] = h;
    }
    p.active = p.hq.map((h, q) => isFinite(h) ? q : -1).filter(q => q >= 0);
    p.maxH = p.active.reduce((m, q) => Math.max(m, p.hq[q]), 0);
    p.sTc = L.sampleStep.map(k => s.cnot[k][1]);
    // Envelope × peak shift for each noisy qubit over its window [t0, t1) (rad/ns), computed once.
    p.win = [];
    for (const q of p.active) {
      const h = p.hq[q], t0 = p.tn + h * p.hop, t1 = Math.min(p.N, t0 + p.dur), n = Math.max(0, t1 - t0);
      const e = new Float64Array(n), amp = p.A * Math.pow(p.keep, h), k = p.noDecay ? 1 : Math.exp(-1 / p.td);
      let v = amp; for (let i = 0; i < n; i++) { e[i] = v; v *= k; }
      p.win[q] = { t0, t1, e };
    }
    // Steady noise is deterministic: integrate the phase Θ once. Θ[te] = phase accumulated during ns 0 … te−1.
    if (p.type !== 'ou') { p.theta = []; for (const q of p.active) p.theta[q] = integrate(p, q, null, 0); }
    return p;
  }
  // Cumulative phase of qubit q. xi: fluctuation array (null = steady), off: index of ξ for t = 0.
  function integrate(p, q, xi, off) {
    const { t0, t1, e } = p.win[q], th = new Float64Array(p.N + 1);
    let acc = 0;
    for (let t = t0; t < t1; t++) { acc += xi ? e[t - t0] * xi[t + off] : e[t - t0]; th[t + 1] = acc; }
    th.fill(acc, Math.max(t1, t0) + 1);
    return th;
  }

  // Envelope (relative, 0…1) of qubit q at ns t; used by tests.
  function env(p, q, t) {
    const w = p.win[q]; if (!w || t < w.t0 || t >= w.t1) return 0;
    return w.e[t - w.t0] / p.A;
  }
  // Standard normal pairs (Marsaglia polar method).
  let spare = null;
  function randn() {
    if (spare !== null) { const v = spare; spare = null; return v; }
    let u, v, s;
    do { u = 2 * Math.random() - 1; v = 2 * Math.random() - 1; s = u * u + v * v; } while (s >= 1 || s === 0);
    const m = Math.sqrt(-2 * Math.log(s) / s); spare = v * m; return u * m;
  }
  // Unit-variance OU sequence of length n (stationary start), one value per ns.
  function ou(n, tc) {
    const x = new Float64Array(Math.max(0, n)), a = Math.exp(-1 / tc), b = Math.sqrt(1 - a * a);
    if (n <= 0) return x;
    x[0] = randn(); for (let i = 1; i < n; i++) x[i] = a * x[i - 1] + b * randn();
    return x;
  }
  const ouStep = p => Math.max(1, Math.min(10, Math.floor(Math.min(p.tc, p.noDecay ? Infinity : p.td) / 20)));
  // OU values on a grid of `step` ns (exact OU transition between grid points), plus one spare point.
  function coarseOU(n, tc, step) {
    const m = Math.ceil(n / step) + 2, c = new Float64Array(m), a = Math.exp(-step / tc), b = Math.sqrt(1 - a * a);
    c[0] = randn(); for (let i = 1; i < m; i++) c[i] = a * c[i - 1] + b * randn();
    return c;
  }
  // Fast path for statistics: Θ of qubit q at its NR sample times only.
  // ξ is linear inside each grid cell, so a segment's sum is (#ns) × e(mid) × mean of its end values.
  function fastTheta(p, q, c, off, step) {
    const { t0, t1 } = p.win[q], out = new Float64Array(NR), amp = p.A * Math.pow(p.keep, p.hq[q]);
    const xi = u => { const i = Math.floor(u / step), f = u / step - i; return c[i] + (c[i + 1] - c[i]) * f; };
    let acc = 0, t = t0;
    for (let r = 0; r < NR; r++) {
      const te = Math.min(r * p.T + p.sTc[q], t1);
      while (t < te) {
        const g = (Math.floor((t + off) / step) + 1) * step - off, tn = Math.min(te, g), m = tn - t;
        const e = p.noDecay ? amp : amp * Math.exp(-((t + tn - 1) / 2 - t0) / p.td);
        acc += m * e * (xi(t + off) + xi(tn - 1 + off)) / 2;
        t = tn;
      }
      out[r] = acc;
    }
    return out;
  }

  // ---------------- one shot ----------------
  // ---------------- MWPM decoder ----------------
  // Exact minimum-weight perfect matching of one round's detection events, where any event may instead
  // be matched to the boundary. Dynamic programming over subsets (at most 12 events for d = 5).
  // Returns the matched pairs (with their paths) and the Z correction they imply.
  function decodeRound(dd) {
    const nq = D * D, ev = [];
    for (let i = 0; i < dd.length; i++) if (dd[i]) ev.push(i);
    const corr = new Uint8Array(nq), pairs = [], k = ev.length;
    if (!k) return { pairs, corr };
    const n = 1 << k, cost = new Float64Array(n).fill(Infinity), from = new Int32Array(n), pi = new Int8Array(n), pj = new Int8Array(n);
    cost[0] = 0;
    for (let m = 0; m < n - 1; m++) {
      if (cost[m] === Infinity) continue;
      let i = 0; while ((m >> i) & 1) i++;                       // lowest unmatched event
      const m2 = m | (1 << i), cb = cost[m] + L.dist[ev[i]][L.B];
      if (cb < cost[m2]) { cost[m2] = cb; from[m2] = m; pi[m2] = i; pj[m2] = -1; }
      for (let j = i + 1; j < k; j++) {
        if ((m >> j) & 1) continue;
        const m3 = m2 | (1 << j), c = cost[m] + L.dist[ev[i]][ev[j]];
        if (c < cost[m3]) { cost[m3] = c; from[m3] = m; pi[m3] = i; pj[m3] = j; }
      }
    }
    for (let m = n - 1; m; m = from[m]) {
      const a = ev[pi[m]], b = pj[m] < 0 ? L.B : ev[pj[m]], P = L.path[a][b];
      pairs.push({ a, b, nodes: P.nodes, qs: P.qs });
      for (const q of P.qs) corr[q] ^= 1;
    }
    return { pairs, corr };
  }

  // Phase only matters at the sample times, so each qubit's cumulative phase Θ(t) is computed once
  // and every round is handled as an event:
  //   Δθ_r = Θ(sample_r) − Θ(sample_{r−1}) → Z error with P = sin²(Δθ_r/2) at readout → X syndromes.
  function shot(p, record) {
    const N = p.N, nq = p.d * p.d, act = p.active, XA = L.X, nx = XA.length, S = p.s, T = p.T;
    // theta[q]: full per-ns Θ (animation and steady noise); thS[q][r]: Θ at round r's sample time.
    const theta = [], thS = [], shiftC = p.maxH * p.hop + 1;
    if (p.type !== 'ou') for (const q of act) theta[q] = p.theta[q];
    else if (record) {
      if (p.corr === 'common') { const xi = ou(N + shiftC + 1, p.tc); for (const q of act) theta[q] = integrate(p, q, xi, shiftC - p.hq[q] * p.hop); }
      else for (const q of act) { const w = p.win[q]; theta[q] = integrate(p, q, ou(w.t1 - w.t0, p.tc), -w.t0); }
    } else {
      const step = ouStep(p);
      if (p.corr === 'common') { const c = coarseOU(N + shiftC + 1, p.tc, step); for (const q of act) thS[q] = fastTheta(p, q, c, shiftC - p.hq[q] * p.hop, step); }
      else for (const q of act) { const w = p.win[q]; thS[q] = fastTheta(p, q, coarseOU(Math.max(0, w.t1 - w.t0), p.tc, step), -w.t0, step); }
    }
    for (const q of act) if (!thS[q]) { thS[q] = new Float64Array(NR); for (let r = 0; r < NR; r++) thS[q][r] = theta[q][r * T + p.sTc[q]]; }
    const base = new Uint8Array(nq), prevS = new Float64Array(nq);
    const s = [], d = [], flips = [], phases = [], sampled = [], dec = [], logical = [], corrTot = new Uint8Array(nq);
    let first = null, prev = new Uint8Array(nx);
    for (let r = 0; r < NR; r++) {
      const f = new Uint8Array(nq), ph = new Float32Array(nq), at = new Float64Array(nq);
      for (const q of act) {
        const th = thS[q][r], dth = th - prevS[q];
        at[q] = th; ph[q] = dth; prevS[q] = th;
        if (dth && Math.random() < SIM.pFlip(dth)) f[q] = 1;
      }
      const bits = new Uint8Array(nx), dd = new Uint8Array(nx), any = [];
      for (let i = 0; i < nx; i++) {
        let par = 0; for (const q of XA[i].qs) par ^= base[q] ^ f[q];
        bits[i] = par; dd[i] = par ^ prev[i]; if (dd[i]) any.push(i);
      }
      for (const q of act) base[q] ^= f[q];
      s.push(bits); d.push(dd); flips.push(f); phases.push(ph); sampled.push(at); prev = bits;
      if (any.length && !first) first = { r: r + 1, t: r * T + S.res, a: any };
      // MWPM on this round's detection events; the correction is tracked in software (Pauli frame).
      const m = decodeRound(dd), cq = [];
      for (let q = 0; q < nq; q++) if (m.corr[q]) { corrTot[q] ^= 1; cq.push(q); }
      let lg = 0; for (const q of L.logQ) lg ^= base[q] ^ corrTot[q];
      dec.push({ pairs: record ? m.pairs : null, cq }); logical.push(lg);
    }
    let ang = null, dw = null;
    if (record) {
      // Per-ns picture for the animation: angle = (Z errors so far)·π + phase since the last reset.
      ang = new Float32Array(nq * N); dw = new Float32Array(nq * N);
      for (const q of act) {
        const th = theta[q]; let b = 0, ref = 0, r = 0;
        for (let t = 0; t < N; t++) {
          // Readout of round r is applied after ns r·T + meas − 1.
          while (r < NR && t >= r * T + S.meas) { b ^= flips[r][q]; ref = sampled[r][q]; r++; }
          ang[q * N + t] = b * Math.PI + th[t + 1] - ref;
          dw[q * N + t] = th[t + 1] - th[t];
        }
      }
    }
    return { s, d, flips, phases, first, ang, dw, dec, logical, fail: logical[NR - 1] };
  }

  // ---------------- state & drawing ----------------
  let p, cur, t = 0, playing = false, last = 0;

  function phaseText(tc) {
    const S = p.s;
    if (tc < S.reset[1]) return 'Reset';
    if (tc < S.h1[1]) return 'H (X checks)';
    for (let k = 0; k < 4; k++) if (tc < S.cnot[k][1]) return 'CNOT layer ' + (k + 1);
    if (tc < S.h2[1]) return 'H (X checks)';
    if (tc < S.ro[1]) return 'Reading out…';
    return 'Idle';
  }

  // Draw the lattice. mode 'live' shows Bloch spheres; mode 'heat' shows statistics.
  function latticeSVG(o) {
    const G = geom(D);
    let h = '';
    // Plaquettes.
    L.anc.forEach((a, i) => {
      const xi = a.type === 'X' ? L.X.indexOf(a) : -1;
      const fill = o.ancFill ? o.ancFill(a, xi) : (a.type === 'X' ? 'var(--accent-bg)' : 'var(--purple-bg)');
      h += `<path d="${G.shape(a)}" fill="${fill}" stroke="${a.type === 'X' ? 'var(--accent)' : 'var(--purple)'}" stroke-opacity="0.45" stroke-width="1"/>`;
    });
    // Couplings ancilla → data.
    L.anc.forEach(a => {
      const [cx, cy] = G.center(a);
      a.steps.forEach((q, k) => {
        if (q < 0) return;
        const [x, y] = G.pos(q), on = o.step === k;
        h += `<line x1="${cx}" y1="${cy}" x2="${x}" y2="${y}" stroke="${on ? (a.type === 'X' ? 'var(--accent)' : 'var(--purple)') : 'var(--border-strong)'}" stroke-width="${on ? 3.5 : 1}"/>`;
      });
    });
    // MWPM matching for the round on screen: teal paths from check to check, or out to the boundary.
    if (o.match) o.match.forEach(m => {
      const pts = [];
      m.nodes.forEach((nd, k) => {
        if (k > 0) pts.push(G.pos(m.qs[k - 1]));
        if (nd !== L.B) pts.push(G.center(L.X[nd]));
        else { const [x, y] = G.pos(m.qs[k - 1]); pts.push([x + (m.qs[k - 1] % D === 0 ? -1 : 1) * G.S * 0.5, y]); }
      });
      h += `<polyline points="${pts.map(p => p.join(',')).join(' ')}" fill="none" stroke="var(--teal)" stroke-width="${D === 3 ? 5 : 4}" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="1 9" opacity="0.95"/>`;
      if (m.b === L.B) { const e = pts[pts.length - 1]; h += T_(e[0], e[1] - 8, 'boundary', { s: 9.5, c: 'var(--teal)', w: 600 }); }
    });
    // Ancilla nodes.
    L.anc.forEach(a => {
      const [cx, cy] = G.center(a), xi = a.type === 'X' ? L.X.indexOf(a) : -1;
      const fired = o.fired && xi >= 0 && o.fired(xi), rr = G.R * 0.5;
      const col = a.type === 'X' ? 'var(--accent)' : 'var(--purple)';
      h += `<rect x="${cx - rr}" y="${cy - rr}" width="${2 * rr}" height="${2 * rr}" rx="4" fill="${fired ? 'var(--coral)' : 'var(--surface)'}" stroke="${fired ? 'var(--coral-dark)' : col}" stroke-width="${fired ? 2.5 : 1.5}"/>`;
      h += T_(cx, cy + 4, a.name, { s: D === 3 ? 11 : 9, w: 600, c: fired ? 'var(--surface)' : col });
      if (o.ancText && xi >= 0) { const s = o.ancText(xi); if (s) h += T_(cx, cy + rr + 12, s, { s: 10, c: 'var(--text2)', w: 600 }); }
    });
    // Data qubits.
    for (let q = 0; q < D * D; q++) {
      const [x, y] = G.pos(q), R = G.R;
      h += `<g class="dq" data-q="${q}">`;
      if (sel[q]) h += `<circle cx="${x}" cy="${y}" r="${R + 6}" fill="none" stroke="var(--coral)" stroke-width="1.5" stroke-dasharray="4 3"/>`;
      if (o.mode === 'live') {
        const a = cur.ang[q * p.N + o.ti], noisy = Math.abs(cur.dw[q * p.N + o.ti]) > 0;
        h += SIM.blochSVG(x, y, R, 0, a, { small: true, ring: noisy ? 'var(--coral)' : null, ringW: noisy ? 2.5 : 1 });
        h += T_(x, y + R + (D === 3 ? 15 : 12), `D${q + 1} · ${SIM.deg(a)}°`, { s: D === 3 ? 11 : 9.5, w: 600, c: noisy ? 'var(--coral-dark)' : 'var(--text)' });
      } else {
        const v = o.dataVal(q);
        h += `<circle cx="${x}" cy="${y}" r="${R * 0.8}" fill="${v.fill}" stroke="var(--border-strong)"/>` + T_(x, y + 4, v.text, { s: D === 3 ? 11 : 9, w: 600 });
        h += T_(x, y + R + 10, 'D' + (q + 1), { s: 10, c: 'var(--text2)' });
      }
      if (o.corr && o.corr.has(q)) {
        h += `<circle cx="${x}" cy="${y}" r="${R + 3}" fill="none" stroke="var(--teal)" stroke-width="3"/>`;
        h += `<rect x="${x + R * 0.55}" y="${y - R - 4}" width="${D === 3 ? 30 : 24}" height="${D === 3 ? 16 : 14}" rx="4" fill="var(--teal)"/>` + T_(x + R * 0.55 + (D === 3 ? 15 : 12), y - R + (D === 3 ? 8 : 7), 'fix Z', { s: D === 3 ? 9.5 : 8, w: 700, c: 'var(--surface)' });
      }
      h += `<circle cx="${x}" cy="${y}" r="${R + 6}" fill="transparent"/></g>`;
    }
    if (o.footer) h += T_(G.W / 2, G.H - 6, o.footer, { s: 12, c: 'var(--text2)' });
    return { h, W: G.W, H: G.H };
  }

  function drawLive() {
    const ti = Math.min(Math.floor(t), p.N - 1), r = Math.floor(ti / p.T), tc = ti - r * p.T, S = p.s;
    const step = S.cnot.findIndex(([a, b]) => tc >= a && tc < b);
    // An X check is shown as fired from the arrival of its detection result until the next result arrives.
    const shown = Math.floor((ti - S.res) / p.T);
    const fired = xi => shown >= 0 && shown < cur.d.length && cur.d[shown][xi] === 1;
    // The decoder acts when a round's result arrives; show that round's matching until the next one.
    const dr = shown >= 0 && shown < cur.dec.length ? cur.dec[shown] : null;
    const { h, W, H } = latticeSVG({ mode: 'live', ti, step: step >= 0 ? step : null, fired, match: dr ? dr.pairs : null, corr: dr ? new Set(dr.cq) : null, footer: `round ${Math.min(r + 1, NR)} of ${NR} · t = ${ti} ns · ${phaseText(tc)}` });
    const svg = $('sl-lattice'); svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.innerHTML = h;
    svg.querySelectorAll('g.dq').forEach(g => g.onclick = () => toggle(+g.dataset.q));

    const Wb = 360, X = v => 10 + v / p.T * (Wb - 20);
    const segs = [[S.reset, 'Reset', 'none'], [S.h1, 'H', 'none'], ...S.cnot.map((c, k) => [c, 'C' + (k + 1), 'var(--accent-bg)']), [S.h2, 'H', 'none'], [S.ro, 'Readout', 'var(--neutral)'], [[S.ro[1], p.T], 'Idle', 'none']];
    let g = T_(10, 16, `One round: T = ${p.T} ns${p.T > p.Tset ? ' (extended to fit)' : ''}`, { a: 'start', s: 12, c: 'var(--text2)' });
    segs.forEach(([[a, b], l, fill]) => {
      if (b <= a) return;
      g += `<rect x="${X(a)}" y="26" width="${X(b) - X(a)}" height="26" fill="${fill}" stroke="var(--border-strong)" stroke-width="0.75"/>`;
      if (X(b) - X(a) > 7 * l.length) g += T_((X(a) + X(b)) / 2, 43, l, { s: 10.5, c: fill === 'var(--accent-bg)' ? 'var(--accent)' : 'var(--text2)' });
    });
    if (S.res <= p.T) g += `<line x1="${X(S.res)}" y1="22" x2="${X(S.res)}" y2="56" stroke="var(--teal)" stroke-width="2"/>` + T_(X(S.res), 68, 'answer', { s: 10.5, c: 'var(--teal)' });
    else g += T_(Wb - 10, 68, `answer ${S.res - p.T} ns into next cycle`, { a: 'end', s: 10.5, c: 'var(--teal)' });
    g += `<line x1="${X(tc)}" y1="22" x2="${X(tc)}" y2="56" stroke="var(--text)" stroke-width="2"/>`;
    $('sl-sched').innerHTML = g;
    $('sl-scrub').max = p.N - 1; $('sl-scrub').value = ti;
  }

  function drawDetGrid() {
    const nx = L.X.length;
    let rows = '';
    for (let i = 0; i < nx; i++) rows += `<tr><td>${L.X[i].name} <span class="note">(${L.X[i].qs.map(q => 'D' + (q + 1)).join(' ')})</span></td>${cur.d.map(dd => dd[i] ? '<td class="hit">●</td>' : '<td>·</td>').join('')}</tr>`;
    rows += `<tr><td style="color:var(--teal)"><b>MWPM fix (Z on)</b></td>${cur.dec.map(dr => `<td style="font-size:11px;color:var(--teal)">${dr.cq.map(q => 'D' + (q + 1)).join(' ') || '·'}</td>`).join('')}</tr>`;
    rows += `<tr><td><b>Logical qubit</b></td>${cur.logical.map(l => l ? '<td class="hit">✗</td>' : '<td style="color:var(--teal)">✓</td>').join('')}</tr>`;
    $('sl-detgrid').innerHTML = `<div class="tw"><table class="simple det" style="font-size:12.5px"><tr><th>Detections this shot</th>${cur.d.map((_, r) => `<th>R${r + 1}</th>`).join('')}</tr>${rows}</table></div>`;
  }

  function drawTimeline() {
    const nq = D * D, lh = D === 3 ? 30 : 20, W = 680, Lx = 74, Rr = 648, X = v => Lx + v / p.N * (Rr - Lx);
    // Rows: either one per data qubit, or grouped under each stabilizer (its data qubits listed below it).
    const mode = $('sl-group').value, rows = [];
    if (mode === 'data') for (let q = 0; q < nq; q++) rows.push({ k: 'data', q });
    else {
      L.X.forEach((a, i) => { rows.push({ k: 'stab', a, i }); a.qs.forEach(q => rows.push({ k: 'data', q, sub: true })); });
      if (mode === 'xz') L.Z.forEach(a => { rows.push({ k: 'stab', a, i: -1 }); a.qs.forEach(q => rows.push({ k: 'data', q, sub: true })); });
    }
    const hh = D === 3 ? 24 : 18;
    let yy = 50;
    rows.forEach(r => { if (r.k === 'stab') { yy += 8; r.y0 = yy; r.y = yy + hh / 2; yy += hh; } else { r.y = yy + lh / 2; yy += lh; } });
    const bottom = yy + 4, H = bottom + 34;
    let max = 0; for (const q of p.active) for (let i = 0; i < p.N; i += 3) max = Math.max(max, Math.abs(cur.dw[q * p.N + i]));
    max = max || 1;
    const title = mode === 'data' ? 'Frequency error δω per data qubit (orange), sample times (blue), X detections per round (top)'
      : 'Each stabilizer (X, Z) with its data qubits below it. Noise (orange) hits data qubits only; ● = stabilizer detection';
    let h = T_(10, 14, title, { a: 'start', s: 11.5, c: 'var(--text2)' });
    // Stabilizer header bands (drawn first so lanes sit on top).
    rows.forEach(r => {
      if (r.k !== 'stab') return;
      const isX = r.a.type === 'X', col = isX ? 'var(--accent)' : 'var(--purple)';
      h += `<rect x="4" y="${r.y0}" width="${W - 8}" height="${hh}" rx="5" fill="${isX ? 'var(--accent-bg)' : 'var(--purple-bg)'}"/>`;
      h += T_(10, r.y + 4, `${r.a.name}`, { a: 'start', s: D === 3 ? 12 : 10, w: 700, c: col });
      if (isX) {
        for (let k = 0; k < NR; k++) if (cur.d[k] && cur.d[k][r.i]) {
          const x = X(Math.min(p.N - 1, k * p.T + p.s.res));
          h += `<circle cx="${x}" cy="${r.y}" r="${D === 3 ? 6 : 5}" fill="var(--coral)" stroke="var(--surface)" stroke-width="1.5"/>`;
          h += T_(x + 9, r.y + 4, cur.s[k][r.i] ? '−1' : '+1', { a: 'start', s: 9.5, w: 600, c: 'var(--coral-dark)' });
        }
      } else h += T_((Lx + Rr) / 2, r.y + 4, 'Z stabilizer: never fires here (the noise is phase only, no bit flips)', { s: 10, c: 'var(--text2)' });
    });
    for (let r = 0; r <= NR; r++) h += `<line x1="${X(r * p.T)}" y1="24" x2="${X(r * p.T)}" y2="${bottom}" stroke="var(--border)"/>`;
    for (let r = 0; r < NR; r++) {
      h += T_(X(r * p.T + p.T / 2), 38, 'R' + (r + 1), { s: 11, c: 'var(--muted)' });
      const n = cur.d[r] ? cur.d[r].reduce((a, b) => a + b, 0) : 0;
      if (n) { const x = X(Math.min(p.N - 1, r * p.T + p.s.res)); h += `<circle cx="${x}" cy="29" r="${Math.min(9, 4 + n)}" fill="var(--coral)"/>` + T_(x, 33, n, { s: 9.5, w: 700, c: 'var(--surface)' }); }
    }
    const sTc = L.sampleStep.map(k => p.s.cnot[k][1]), amp = lh * 0.4;
    for (const row of rows) {
      if (row.k !== 'data') continue;
      const q = row.q, y = row.y;
      h += T_(row.sub ? 24 : 10, y + 4, 'D' + (q + 1), { a: 'start', s: D === 3 ? 12 : 10, w: sel[q] ? 700 : 600, c: sel[q] ? 'var(--coral-dark)' : 'var(--text)' });
      h += `<line x1="${Lx}" y1="${y}" x2="${Rr}" y2="${y}" stroke="var(--border)"/>`;
      if (isFinite(p.hq[q])) {
        const pts = [], stepI = Math.max(1, Math.floor(p.N / 600));
        for (let i = 0; i < p.N; i += stepI) pts.push(`${X(i).toFixed(1)},${(y - amp * cur.dw[q * p.N + i] / max).toFixed(1)}`);
        h += `<polyline points="${pts.join(' ')}" fill="none" stroke="var(--coral)" stroke-width="1.4"/>`;
      }
      for (let r = 0; r < NR; r++) { const x = X(r * p.T + sTc[q]); h += `<line x1="${x}" y1="${y - 4}" x2="${x}" y2="${y + 4}" stroke="var(--accent)" stroke-width="1.6"/>`; }
      cur.phases.forEach((ph, r) => {
        const v = ph[q] * 180 / Math.PI, fl = cur.flips[r] && cur.flips[r][q];
        if (Math.abs(v) >= 1 && D === 3) h += T_(X(r * p.T + sTc[q]) + 2, y - 7, (v > 0 ? '+' : '−') + Math.abs(v).toFixed(0) + '°', { s: 9, a: 'start', c: fl ? 'var(--coral-dark)' : 'var(--text2)', w: fl ? 700 : 400 });
        if (fl) h += T_(X(r * p.T + p.s.meas), y + (D === 3 ? 14 : 9), 'flip', { s: D === 3 ? 10 : 8.5, c: 'var(--coral-dark)', w: 700 });
      });
    }
    h += `<line x1="${X(p.tn)}" y1="24" x2="${X(p.tn)}" y2="${bottom}" stroke="var(--coral)" stroke-dasharray="4 4"/>` + T_(X(p.tn), bottom + 14, 'noise starts', { s: 11, c: 'var(--coral-dark)' });
    h += `<line x1="${X(t)}" y1="24" x2="${X(t)}" y2="${bottom}" stroke="var(--text)" stroke-width="1.5"/>`;
    [0, 0.25, 0.5, 0.75, 1].forEach(f => h += T_(X(f * p.N), bottom + 28, Math.round(f * p.N / 1000 * 10) / 10 + ' µs', { s: 10.5, c: 'var(--muted)' }));
    const svg = $('sl-time'); svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.innerHTML = h;
  }

  function noiseText() {
    const n = sel.filter(Boolean).length, names = sel.map((v, q) => v ? 'D' + (q + 1) : null).filter(Boolean);
    const who = n === 0 ? 'no qubit' : n === D * D ? `all ${n} data qubits` : names.join(', ');
    const spread = p.prop && p.active.length > n ? `; spreads to ${p.active.length - n} more (${p.hop} ns, ${Math.round(p.keep * 100)}% per hop, ≤ ${p.maxh} hops)` : '';
    return `<b>Noise:</b> ${Math.round(p.fMHz * 1000)} kHz on ${who}, ${p.tn}–${p.tn + p.dur} ns${p.noDecay ? ', no decay' : `, t<sub>d</sub> = ${p.td} ns`}${p.type === 'ou' ? `, OU (τc = ${p.tc} ns, ${p.corr === 'common' ? 'common-mode' : 'independent'})` : ', steady'}${spread}.`;
  }
  function summary() {
    const parts = [noiseText()];
    if (cur.first && cur.first.t <= t + 1) parts.push(`<b>This shot:</b> first detection in round ${cur.first.r} by ${cur.first.a.map(i => L.X[i].name).join(', ')}, result at ${cur.first.t} ns. <b>Latency: ${cur.first.t - p.tn} ns.</b>`);
    else if (t >= p.N - 1) parts.push('<b>This shot:</b> no detection in 8 rounds.');
    // Decoder status for the latest round whose result has arrived.
    const shown = Math.min(NR - 1, Math.floor((Math.floor(t) - p.s.res) / p.T));
    if (shown >= 0) {
      const dr = cur.dec[shown], nm = i => i === L.B ? 'boundary' : L.X[i].name;
      const what = dr.pairs.length ? dr.pairs.map(m => `${nm(m.a)}–${nm(m.b)}`).join(', ') + ` → fix Z on ${dr.cq.map(q => 'D' + (q + 1)).join(', ') || '(cancels)'}` : 'nothing to match';
      const lg = cur.logical[shown];
      parts.push(`<b>MWPM, round ${shown + 1}:</b> ${what}. <b>Logical qubit: ${lg ? '<span style="color:var(--coral-dark)">FLIPPED (logical error)</span>' : '<span style="color:var(--teal)">OK</span>'}</b>`);
    }
    $('sl-ans').innerHTML = parts.join('<br>');
  }
  function render() { drawLive(); drawTimeline(); summary(); }

  // ---------------- many shots ----------------
  let hist = null, selShot = 0, runId = 0;
  // Run SHOTS shots in chunks and summarise them.
  function computeStats(SHOTS, keepRecs, onProgress, onDone) {
    const id = ++runId, nx = L.X.length, nq = D * D, recs = [];
    const lat = [], byRound = Array(NR).fill(0), evRound = Array(NR).fill(0), ancAny = Array(nx).fill(0), ancEv = Array(nx).fill(0), zRate = Array(nq).fill(0);
    let det = 0, done = 0, fails = 0, zShots = 0;
    const logR = Array(NR).fill(0);
    const chunk = () => {
      if (id !== runId) return;
      const end = Math.min(SHOTS, done + 100);
      for (; done < end; done++) {
        const o = shot(p, false);
        const seen = new Uint8Array(nx);
        o.d.forEach((dd, r) => { let n = 0; for (let i = 0; i < nx; i++) if (dd[i]) { n++; ancEv[i]++; seen[i] = 1; } if (n) byRound[r]++; evRound[r] += n; });
        seen.forEach((v, i) => ancAny[i] += v);
        o.flips.forEach(f => { for (let q = 0; q < nq; q++) zRate[q] += f[q]; });
        if (o.first) { det++; lat.push(o.first.t - p.tn); }
        if (o.fail) fails++;
        o.logical.forEach((l, r) => logR[r] += l);
        if (o.flips.some(f => f.some(v => v))) zShots++;
        if (keepRecs) recs.push(o);
      }
      if (done < SHOTS) { onProgress(done); setTimeout(chunk, 0); return; }
      lat.sort((a, b) => a - b);
      const hist = Array(NR + 1).fill(0);                         // latency histogram, one bin per cycle
      lat.forEach(v => hist[Math.min(NR, Math.floor(v / p.T))]++);
      onDone({
        shots: SHOTS, d: D, rounds: NR, det, fails, zShots,
        latMean: lat.length ? lat.reduce((a, b) => a + b, 0) / lat.length : null, latMed: lat.length ? lat[Math.floor(lat.length / 2)] : null,
        latHistPerCycle: hist, byRound, evRound, logR, ancAny, ancEv, zRate,
        totalEv: ancEv.reduce((a, b) => a + b, 0), totalZ: zRate.reduce((a, b) => a + b, 0)
      }, recs);
    };
    chunk();
  }
  function runStats(SHOTS) {
    computeStats(SHOTS, true, done => { $('sl-stats').innerHTML = `<p class="note">Running… ${done.toLocaleString()} / ${SHOTS.toLocaleString()} shots</p>`; }, (sum, recs) => {
      renderStats(sum, '');
      hist = { n: SHOTS, T: p.T, res: p.s.res, tn: p.tn, recs };
      selShot = Math.max(0, recs.findIndex(r => r.first));
      $('sl-hist').style.display = ''; $('sl-shot').max = SHOTS; $('sl-shoterr').textContent = '';
      renderShot();
    });
  }
  // Draw a summary. banner: optional HTML shown above it.
  function renderStats(S, banner) {
    const SHOTS = S.shots, nx = L.X.length, { det, fails, zShots, byRound, evRound, logR, ancAny, ancEv, zRate, totalEv, totalZ } = S;
    const mean = S.latMean, med = S.latMed;
    {
      const maxAny = Math.max(1, ...ancAny), maxZ = Math.max(1e-9, ...zRate);
      const heat = latticeSVG({
        mode: 'heat',
        ancFill: (a, xi) => xi < 0 ? 'var(--purple-bg)' : `color-mix(in srgb, var(--coral) ${Math.round(85 * ancAny[xi] / maxAny)}%, var(--accent-bg))`,
        ancText: xi => (100 * ancAny[xi] / SHOTS).toFixed(0) + '%',
        dataVal: q => ({ fill: zRate[q] ? `color-mix(in srgb, var(--coral) ${Math.round(70 * zRate[q] / maxZ)}%, var(--surface))` : 'var(--surface)', text: (zRate[q] / SHOTS).toFixed(2) }),
        footer: 'X checks: % of shots with ≥ 1 detection · data: mean Z errors per shot'
      });
      $('sl-stats').innerHTML = `${banner || ''}<div class="stats">
        <div class="stat"><span>Shots with a detection</span><b>${(100 * det / SHOTS).toFixed(1)}%</b></div>
        <div class="stat"><span>Mean latency</span><b>${det ? Math.round(mean) + ' ns' : '—'}</b></div>
        <div class="stat"><span>Median latency</span><b>${det ? Math.round(med) + ' ns' : '—'}</b></div>
        <div class="stat"><span>Detection events / shot</span><b>${(totalEv / SHOTS).toFixed(2)}</b></div>
        <div class="stat"><span>Z errors / shot (hidden)</span><b>${(totalZ / SHOTS).toFixed(2)}</b></div></div>
        <div class="stats">
        <div class="stat" style="background:var(--teal-bg)"><span>Shots with ≥ 1 Z error (physical)</span><b>${(100 * zShots / SHOTS).toFixed(1)}%</b></div>
        <div class="stat" style="background:var(--teal-bg)"><span>Logical error rate after MWPM (8 rounds)</span><b style="color:${fails ? 'var(--coral-dark)' : 'var(--teal)'}">${(100 * fails / SHOTS).toFixed(2)}%</b></div>
        <div class="stat" style="background:var(--teal-bg)"><span>Errors fixed by MWPM</span><b>${zShots ? (100 * (zShots - fails) / zShots).toFixed(1) + '%' : '—'}</b><span>of shots that had a Z error</span></div></div>
        <div class="two"><div class="heat"><svg viewBox="0 0 ${heat.W} ${heat.H}">${heat.h}</svg></div>
        <div class="tw"><table class="simple"><tr><th>X check</th><th>Data qubits</th><th>P(fires ≥ 1)</th><th>Events / shot</th></tr>
          ${L.X.map((a, i) => `<tr><td>${a.name}</td><td>${a.qs.map(q => 'D' + (q + 1)).join(' ')}</td><td>${(100 * ancAny[i] / SHOTS).toFixed(1)}%</td><td>${(ancEv[i] / SHOTS).toFixed(3)}</td></tr>`).join('')}</table></div></div>
        <div class="tw"><table class="simple"><tr><th>Round</th>${byRound.map((_, r) => `<th>R${r + 1}</th>`).join('')}</tr>
          <tr><td>Shots with a detection</td>${byRound.map(k => `<td>${(100 * k / SHOTS).toFixed(1)}%</td>`).join('')}</tr>
          <tr><td>Mean events</td>${evRound.map(k => `<td>${(k / SHOTS).toFixed(2)}</td>`).join('')}</tr>
          <tr><td>Logical qubit flipped (after MWPM)</td>${logR.map(k => `<td>${(100 * k / SHOTS).toFixed(2)}%</td>`).join('')}</tr></table></div>
        <p class="note">${SHOTS.toLocaleString()} shots × ${NR} rounds × ${nx} X checks = ${(SHOTS * NR * nx).toLocaleString()} syndrome bits. Latency: noise onset to arrival of the first detection result from any X check. Statistical uncertainty ≈ ±${(100 / Math.sqrt(SHOTS)).toFixed(SHOTS > 1e5 ? 3 : 1)}%.</p>`;
    }
  }

  const resTime = r => r * hist.T + hist.res;
  const sign = b => b ? '−1' : '+1';
  const degS = x => (x >= 0 ? '+' : '−') + Math.abs(x * 180 / Math.PI).toFixed(1) + '°';
  function renderShot() {
    const rec = hist.recs[selShot], nq = D * D;
    $('sl-shot').value = selShot + 1;
    const cols = rec.s.map((_, r) => r);
    let rows = L.X.map((a, i) => `<tr><td>${a.name}</td>${cols.map(r => `<td class="${rec.d[r][i] ? 'hit' : ''}">${sign(rec.s[r][i])}</td>`).join('')}</tr>`).join('');
    rows += `<tr><td>Z errors (hidden)</td>${cols.map(r => `<td style="font-size:12px">${rec.flips[r] ? [...rec.flips[r]].map((v, q) => v ? 'D' + (q + 1) : null).filter(Boolean).join(' ') || '—' : '—'}</td>`).join('')}</tr>`;
    rows += `<tr><td style="color:var(--teal)">MWPM fix (Z on)</td>${cols.map(r => `<td style="font-size:12px;color:var(--teal)">${rec.dec[r].cq.map(q => 'D' + (q + 1)).join(' ') || '—'}</td>`).join('')}</tr>`;
    rows += `<tr><td>Logical qubit</td>${cols.map(r => rec.logical[r] ? '<td class="hit">✗ flipped</td>' : '<td style="color:var(--teal)">✓</td>').join('')}</tr>`;
    rows += `<tr><td>Phase Δθ (hidden)</td>${cols.map(r => `<td style="font-size:11.5px;color:var(--text2)">${rec.phases[r] ? [...rec.phases[r]].map((x, q) => Math.abs(x) * 180 / Math.PI >= 0.5 ? `D${q + 1} ${degS(x)}` : null).filter(Boolean).join('<br>') || '—' : '—'}</td>`).join('')}</tr>`;
    $('sl-shotview').innerHTML = `<div class="tw"><table class="simple det"><tr><th>Shot ${selShot + 1}</th>${cols.map(r => `<th>R${r + 1}<br><span class="note">${resTime(r)} ns</span></th>`).join('')}</tr>${rows}</table></div>
      <p class="note">${rec.first ? `First detection: round ${rec.first.r} (${rec.first.a.map(i => L.X[i].name).join(', ')}), ${rec.first.t} ns, ${rec.first.t - hist.tn} ns after onset.` : 'No detection in this shot.'} Highlighted cells are detection events (syndrome changed since the previous round).</p>`;
  }
  function csv() {
    const nq = D * D, head = ['shot', 'round', 'result_time_ns', ...L.X.map(a => a.name + '_syndrome'), ...L.X.map(a => a.name + '_detection'), 'z_errors_hidden', 'mwpm_correction', 'logical_flipped', ...Array.from({ length: nq }, (_, q) => `dtheta_D${q + 1}_deg`)];
    const lines = [head.join(',')];
    hist.recs.forEach((rec, i) => rec.s.forEach((b, r) => lines.push([i + 1, r + 1, resTime(r), ...[...b].map(sign), ...rec.d[r], `"${[...rec.flips[r]].map((v, q) => v ? 'D' + (q + 1) : null).filter(Boolean).join(' ')}"`, `"${rec.dec[r].cq.map(q => 'D' + (q + 1)).join(' ')}"`, rec.logical[r], ...[...rec.phases[r]].map(x => (x * 180 / Math.PI).toFixed(3))].join(','))));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' }));
    a.download = `surface_d${D}_syndrome_history.csv`; a.click(); URL.revokeObjectURL(a.href);
  }
  function go(i) { if (!hist) return; $('sl-shoterr').textContent = ''; selShot = Math.min(hist.n - 1, Math.max(0, i)); renderShot(); }
  $('sl-prev').onclick = () => go(selShot - 1);
  $('sl-next').onclick = () => go(selShot + 1);
  $('sl-nextdet').onclick = () => { if (!hist) return; for (let k = 1; k <= hist.n; k++) { const i = (selShot + k) % hist.n; if (hist.recs[i].first) return go(i); } };
  $('sl-shot').oninput = () => { const v = Number($('sl-shot').value); if (hist && Number.isInteger(v) && v >= 1 && v <= hist.n) go(v - 1); else if (hist) $('sl-shoterr').textContent = `Enter a shot number from 1 to ${hist.n}.`; };
  $('sl-csv').onclick = () => hist && csv();

  // ---------------- OU model tab: the calculation, with the user's own numbers ----------------
  function fx(x, n = 4) {
    if (!isFinite(x)) return '—';
    if (x === 0) return '0';
    const a = Math.abs(x);
    if (a >= 1e4 || a < 1e-3) { const [m, e] = x.toExponential(n - 1).split('e'); return `${m.replace('-', '−')} × 10<sup>${String(+e).replace('-', '−')}</sup>`; }
    return String(+x.toPrecision(n)).replace('-', '−');
  }
  const dg = x => fx(x * 180 / Math.PI, 3) + '°';

  function renderOU() {
    const nq = D * D, sq = $('ou-q'), N = p.N, T = p.T, S = p.s, ou = p.type === 'ou';
    if (sq.options.length !== nq) { sq.innerHTML = Array.from({ length: nq }, (_, q) => `<option value="${q}">D${q + 1}</option>`).join(''); sq.dataset.auto = '1'; }
    if (sq.dataset.auto === '1') sq.value = p.active.length ? p.active[0] : 0;
    if (!$('ou-body')) return;          // the worked-numbers section is not on the page
    const q = +sq.value, h = p.hq[q], noisy = isFinite(h);
    const tc = p.tc, a = Math.exp(-1 / tc), b = Math.sqrt(1 - a * a), A = p.A, sT = p.sTc[q];
    const fkHz = Math.round(p.fMHz * 1000);
    let H = '';

    // 1. Inputs.
    const inp = [
      ['Noise type', ou ? `OU (fluctuating), ${p.corr === 'common' ? 'common-mode: one ξ(t) shared by all noisy qubits' : 'independent: each noisy qubit has its own ξ(t)'}` : 'Steady: ξ(t) = 1'],
      ['Correlation time τ<sub>c</sub>', ou ? `${tc} ns` : '— (steady)'],
      ['Peak frequency shift f', `${fkHz} kHz = ${fx(p.fMHz)} MHz`],
      ['Onset t<sub>n</sub>, duration', `${p.tn} ns, ${p.dur} ns`],
      ['Decay time t<sub>d</sub>', p.noDecay ? 'none' : `${p.td} ns`],
      ['Spreading', p.prop ? `on: ${p.hop} ns and ${Math.round(p.keep * 100)}% per hop, ≤ ${p.maxh} hops` : 'off'],
      ['Cycle time T', `${T} ns`],
      [`D${q + 1} sampled at`, `${sT} ns into each cycle (end of CNOT layer ${L.sampleStep[q] + 1}, from its X checks ${L.xOf[q].map(i => L.X[i].name).join(', ')})`],
      ['Time step Δt', '1 ns']
    ];
    H += `<div class="step"><h3><span class="n">A</span>Your inputs</h3><table class="simple">${inp.map(([k, v]) => `<tr><td style="width:240px">${k}</td><td>${v}</td></tr>`).join('')}</table></div>`;

    if (!noisy) {
      H += `<div class="step"><h3><span class="n">B</span>D${q + 1} gets no noise</h3><p>With the current settings, D${q + 1} is not one of the chosen qubits${p.prop ? ' and is more than ' + p.maxh + ' hops away from them' : ''}, so δω(t) = 0, θ stays 0 and it never gets a Z error. Pick a noisy qubit above (noisy now: ${p.active.map(k => 'D' + (k + 1)).join(', ') || 'none'}).</p></div>`;
      $('ou-body').innerHTML = H; return;
    }

    // 2. OU recurrence constants.
    if (ou) H += `<div class="step"><h3><span class="n">B</span>The OU process ξ(t): your τ<sub>c</sub> gives the update rule</h3>
      <div class="eq">a = e<sup>−Δt/τ<sub>c</sub></sup> = e<sup>−1/${tc}</sup> = <b>${a.toFixed(6)}</b></div>
      <div class="eq">b = √(1 − a²) = √(1 − ${(a * a).toFixed(6)}) = <b>${b.toFixed(6)}</b></div>
      <div class="eq">ξ(t + 1 ns) = <b>${a.toFixed(6)}</b> · ξ(t) + <b>${b.toFixed(6)}</b> · n(t),&nbsp;&nbsp; n(t) ~ N(0, 1) (a fresh random number every ns)</div>
      <p class="note">This keeps Var[ξ] = b² / (1 − a²) = 1 for every τ<sub>c</sub> (variance-normalized). It is the exact discrete form of dξ = −ξ/τ<sub>c</sub> dt + √(2/τ<sub>c</sub>) dW, with √(2/τ<sub>c</sub>) = ${fx(Math.sqrt(2 / tc))} ns<sup>−1/2</sup>. Correlation between two times: ⟨ξ(t)ξ(t+τ)⟩ = e<sup>−τ/τc</sup>, so after ${tc} ns the noise has kept e<sup>−1</sup> = 37% of its memory.</p></div>`;
    else H += `<div class="step"><h3><span class="n">B</span>Steady noise</h3><p>ξ(t) = 1 at all times, so there is no randomness in δω(t): every shot has the same phase, and only the Z-error draw is random.</p></div>`;

    // 3. Frequency shift on this qubit.
    const t0 = p.tn + h * p.hop, t1 = Math.min(N, t0 + p.dur), amp = Math.pow(p.keep, h);
    H += `<div class="step"><h3><span class="n">C</span>Frequency error on D${q + 1}: δω(t) = A · env(t) · ξ(t)</h3>
      <div class="eq">A = 2π · f = 2π × ${fx(p.fMHz)} MHz = 2π × ${fx(p.fMHz * 1e-3)} ns<sup>−1</sup> = <b>${fx(A)} rad/ns</b></div>
      <div class="eq">${h ? `D${q + 1} is ${h} hop${h > 1 ? 's' : ''} from the nearest chosen qubit: t<sub>0</sub> = t<sub>n</sub> + ${h} × ${p.hop} = <b>${t0} ns</b>, amplitude kept = ${p.keep}<sup>${h}</sup> = <b>${fx(amp)}</b>` : `D${q + 1} is a chosen qubit: t<sub>0</sub> = t<sub>n</sub> = <b>${t0} ns</b>, amplitude kept = <b>1</b>`}</div>
      <div class="eq">env(t) = ${h ? fx(amp) + ' · ' : ''}${p.noDecay ? '1' : `e<sup>−(t − ${t0})/${p.td}</sup>`}&nbsp; for ${t0} ≤ t &lt; ${t0 + p.dur} ns, otherwise 0</div>
      <div class="eq">θ(t) = Σ δω(t′) · Δt &nbsp;(sum over every ns since the last reset). This is the exact rotation for H = ħ δω(t) Z / 2.</div></div>`;

    // 4. First nanoseconds of this shot.
    const xiAt = t => { const e = env(p, q, t); return e ? cur.dw[q * N + t] / (A * e) : NaN; };
    let rows = '', cum = 0;
    for (let t = 0; t < t0 && t < N; t++) cum += cur.dw[q * N + t];
    for (let t = t0; t < Math.min(t1, t0 + 6); t++) {
      const xi = xiAt(t), prevXi = t > t0 ? xiAt(t - 1) : NaN, n = ou && t > t0 ? (xi - a * prevXi) / b : NaN, dw = cur.dw[q * N + t];
      cum += dw;
      rows += `<tr><td>${t}</td><td>${fx(xi, 5)}</td><td>${ou ? (t > t0 ? fx(n, 4) : 'start: ξ ~ N(0,1)') : '—'}</td><td>${fx(env(p, q, t), 5)}</td><td>${fx(dw, 4)}</td><td>${fx(cum, 4)}</td><td>${dg(cum)}</td></tr>`;
    }
    const xi0 = xiAt(t0), xi1 = xiAt(t0 + 1);
    H += `<div class="step"><h3><span class="n">D</span>The first nanoseconds of this shot on D${q + 1}</h3>
      ${ou && isFinite(xi1) ? `<div class="eq">Example: ξ(${t0 + 1}) = ${a.toFixed(6)} × ${fx(xi0, 5)} + ${b.toFixed(6)} × n = <b>${fx(xi1, 5)}</b> &nbsp;⇒&nbsp; the random number drawn was n = <span class="res">${fx((xi1 - a * xi0) / b, 4)}</span></div>
      <div class="eq">δω(${t0 + 1}) = ${fx(A)} × ${fx(env(p, q, t0 + 1), 5)} × ${fx(xi1, 5)} = <b>${fx(cur.dw[q * N + t0 + 1], 4)} rad/ns</b></div>` : ''}
      <div class="tw"><table class="simple calc"><tr><th>t (ns)</th><th>ξ(t)</th><th>random n(t)</th><th>env(t)</th><th>δω(t) (rad/ns)</th><th>θ(t) (rad)</th><th>θ(t)</th></tr>${rows}</table></div>
      <p class="note">…and so on, one step per ns, until the noise window ends at ${t0 + p.dur} ns.</p></div>`;

    // 5. Every round: phase picked up, flip probability, theory.
    const theory = (lo, hi) => {     // OU theory for the phase picked up in [lo, hi): RMS and E[P]
      const l = Math.max(lo, t0), u = Math.min(hi, t1), dl = u - l;
      if (dl <= 0) return { rms: 0, ep: 0, exact: 0 };
      let sumE = 0; for (let t = l; t < u; t++) sumE += env(p, q, t);
      const eMid = sumE / dl;
      if (!ou) return { exact: A * sumE };
      const s2 = (A * eMid) ** 2 * 2 * tc * tc * (dl / tc - 1 + Math.exp(-dl / tc));
      return { rms: Math.sqrt(s2), ep: (1 - Math.exp(-s2 / 2)) / 2, s2, dl, eMid };
    };
    let rr = '', ex = -1;
    for (let r = 0; r < NR; r++) {
      const sTime = r * T + sT, prevS = r ? (r - 1) * T + sT : 0, d = cur.phases[r][q], P = SIM.pFlip(d), fl = cur.flips[r][q], th = theory(prevS, sTime);
      if (ex < 0 && fl) ex = r;
      rr += `<tr><td>R${r + 1}</td><td>${prevS}–${sTime}</td><td>${fx(d, 4)}</td><td>${dg(d)}</td><td>${(100 * P).toFixed(2)}%</td><td>${fl ? '<b style="color:var(--coral-dark)">yes</b>' : 'no'}</td>${ou ? `<td>${dg(th.rms)}</td><td>${(100 * th.ep).toFixed(2)}%</td>` : `<td>${dg(th.exact)}</td>`}</tr>`;
    }
    if (ex < 0) ex = cur.phases.findIndex(ph => Math.abs(ph[q]) > 1e-9);
    if (ex < 0) ex = 0;
    const exS = ex * T + sT, exPrev = ex ? (ex - 1) * T + sT : 0, d = cur.phases[ex][q], th = theory(exPrev, exS);
    H += `<div class="step"><h3><span class="n">E</span>Each round: phase since the last sample → chance of a Z error</h3>
      <div class="eq">Δθ<sub>r</sub> = θ(sample<sub>r</sub>) − θ(sample<sub>r−1</sub>),&nbsp;&nbsp; P(Z error) = sin²(Δθ<sub>r</sub> / 2)</div>
      <div class="eq">Round ${ex + 1} (worked): Δθ = phase picked up from ${exPrev} to ${exS} ns = <b>${fx(d, 4)} rad = ${dg(d)}</b> &nbsp;⇒&nbsp; P = sin²(${fx(d / 2, 4)}) = <b>${(100 * SIM.pFlip(d)).toFixed(2)}%</b> &nbsp;⇒&nbsp; random draw gave <span class="res">${cur.flips[ex][q] ? 'a Z error' : 'no Z error'}</span></div>
      ${ou && th.dl ? `<div class="eq">OU theory for that round: Var[Δθ] = (A · env)² · 2τ<sub>c</sub>² (Δ/τ<sub>c</sub> − 1 + e<sup>−Δ/τ<sub>c</sub></sup>) with Δ = ${th.dl} ns, env ≈ ${fx(th.eMid, 4)}<br>= (${fx(A * th.eMid)})² × 2 × ${tc}² × (${fx(th.dl / tc)} − 1 + ${fx(Math.exp(-th.dl / tc))}) = <b>${fx(th.s2, 4)} rad²</b> &nbsp;⇒&nbsp; RMS Δθ = <b>${dg(th.rms)}</b>, &nbsp;E[P] = (1 − e<sup>−Var/2</sup>)/2 = <b>${(100 * th.ep).toFixed(2)}%</b></div>` : ''}
      ${!ou && th.exact !== undefined ? `<div class="eq">Steady noise, exact: Δθ = A · Σ env(t) = <b>${dg(th.exact)}</b>, the same in every shot</div>` : ''}
      <div class="tw"><table class="simple calc"><tr><th>Round</th><th>Interval (ns)</th><th>Δθ (rad)</th><th>Δθ</th><th>P = sin²(Δθ/2)</th><th>Z error this shot?</th>${ou ? '<th>Theory: RMS Δθ</th><th>Theory: E[P]</th>' : '<th>Exact Δθ</th>'}</tr>${rr}</table></div>
      <p class="note">${ou ? 'This shot is one random realisation; the theory columns are the average over many shots for the same inputs (press Run in the Lab tab to compare).' : ''} The phase after the sample counts toward the next round, and θ is reset at readout.</p></div>`;

    // 6. What the stabilizers see and what MWPM does, for the worked round.
    const fl = cur.flips[ex], chk = L.xOf[q].map(i => {
      const a2 = L.X[i], bit = cur.s[ex][i], prevBit = ex ? cur.s[ex - 1][i] : 0;
      return `<div class="eq">${a2.name} = parity of the Z errors so far on ${a2.qs.map(k => 'D' + (k + 1)).join(', ')} = <b>${bit}</b> → eigenvalue <b>${bit ? '−1' : '+1'}</b>; &nbsp;detection = ${bit} ⊕ ${prevBit} (previous round) = <span class="res">${bit ^ prevBit}</span></div>`;
    }).join('');
    const dr = cur.dec[ex], nm = i => i === L.B ? 'boundary' : L.X[i].name;
    H += `<div class="step"><h3><span class="n">F</span>Round ${ex + 1}: what the stabilizers see and what MWPM does</h3>
      <p>Z errors in round ${ex + 1}: ${[...fl].map((v, k) => v ? 'D' + (k + 1) : null).filter(Boolean).join(', ') || 'none'}. D${q + 1} is checked by ${L.xOf[q].map(i => L.X[i].name).join(' and ')}:</p>${chk}
      <div class="eq">MWPM: ${dr.pairs.length ? dr.pairs.map(m => `${nm(m.a)}–${nm(m.b)} (weight ${m.qs.length})`).join(', ') + ` → fix Z on <b>${dr.cq.map(k => 'D' + (k + 1)).join(', ') || 'nothing (paths cancel)'}</b>` : 'no detection events, nothing to match'} &nbsp;⇒&nbsp; logical qubit: <span class="res">${cur.logical[ex] ? 'FLIPPED' : 'OK'}</span></div></div>`;

    $('ou-body').innerHTML = H;
  }
  $('ou-q').onchange = () => { $('ou-q').dataset.auto = '0'; renderOU(); document.dispatchEvent(new Event('slab:shot')); };
  $('ou-new').onclick = () => { stop(); newShot(); };
  document.querySelectorAll('.tabs button').forEach(btn => btn.onclick = () => {
    const ouTab = btn.dataset.tab === 'ou';
    $('tab-ou').hidden = !ouTab; $('tab-lab').hidden = ouTab;
    document.querySelectorAll('.tabs button').forEach(b2 => { b2.classList.toggle('on', b2 === btn); b2.setAttribute('aria-selected', b2 === btn); });
    if (ouTab) { stop(); renderOU(); document.dispatchEvent(new Event('slab:shot')); }
  });

  // ---------------- qubit picker ----------------
  function drawPicker() {
    const n = sel.filter(Boolean).length;
    $('sl-pickinfo').textContent = `${n} of ${D * D} data qubits chosen.`;
    const el = $('sl-pick'); el.style.gridTemplateColumns = `repeat(${D}, 1fr)`;
    el.innerHTML = sel.map((v, q) => `<button class="${v ? 'on' : ''}" data-q="${q}" aria-pressed="${v}">D${q + 1}</button>`).join('');
    el.querySelectorAll('button').forEach(b => b.onclick = () => toggle(+b.dataset.q));
    $('sl-rn').max = D * D;
  }
  function selChanged() { drawPicker(); stop(); newShot(); }
  function toggle(q) { sel[q] = !sel[q]; selChanged(); }
  $('sl-all').onclick = () => { sel = sel.map(() => true); selChanged(); };
  $('sl-none').onclick = () => { sel = sel.map(() => false); selChanged(); };
  $('sl-rand').onclick = () => {
    const n = SIM.readCount('sl-rn', 'sl-rerr', 1, D * D); if (n === null) return;
    const qs = [...Array(D * D).keys()];
    for (let i = qs.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [qs[i], qs[j]] = [qs[j], qs[i]]; }
    sel = sel.map(() => false); qs.slice(0, n).forEach(q => sel[q] = true); selChanged();
  };

  function setDistance(d) {
    D = d; L = buildLattice(d);
    sel = Array(d * d).fill(false); sel[Math.floor(d / 2) * d + Math.floor(d / 2)] = true;   // centre qubit
    $('sl-maxh').max = 2 * (d - 1);
    // d = 5: lattice gets the full panel width, side info goes below it.
    $('sl-lattice').parentElement.style.gridTemplateColumns = d === 5 ? 'minmax(0, 1fr)' : '';
    $('sl-lattice').style.maxWidth = d === 5 ? '680px' : ''; $('sl-lattice').style.margin = '0 auto';
    drawPicker();
  }

  // ---------------- controls ----------------
  function stop() { playing = false; $('sl-play').textContent = 'Play'; }
  function newShot() {
    runId++;
    p = P(); cur = shot(p, true); t = 0; hist = null;
    $('sl-hist').style.display = 'none'; $('sl-stats').innerHTML = '<p class="note">Set the number of shots and press Run.</p>';
    drawDetGrid(); render();
    if (!$('tab-ou').hidden) { renderOU(); document.dispatchEvent(new Event('slab:shot')); }
  }
  function loop(ts) {
    const dt = (ts - last) / 1000; last = ts;
    if (playing) { t = Math.min(p.N - 1, t + Math.min(dt, 0.1) * +$(ids.speed).value); if (t >= p.N - 1) stop(); render(); }
    requestAnimationFrame(loop);
  }
  function label(k) {
    const el = $(ids[k]), out = $(ids[k] + 'v'); if (!out) return;
    let v = el.value;
    if (k === 'f') { v = Math.round(+v * 1000) + ' kHz'; const hi = +el.value > 0.14; $('sl-fhint').textContent = hi ? 'Above the typical 5–140 kHz range: exaggerated for illustration.' : 'Typical transmon range: 5–140 kHz.'; $('sl-fhint').style.color = hi ? 'var(--coral-dark)' : ''; }
    else if (k === 'keep') v = Math.round(+v * 100) + '%';
    else if (k === 'td') v = +v >= 20000 ? 'none' : v + ' ns';
    else if (k === 'maxh') v = v + (+v === 1 ? ' hop' : ' hops');
    else v = v + (units[k] || '');
    out.textContent = v;
  }
  Object.keys(ids).forEach(k => {
    const el = $(ids[k]); label(k);
    el.addEventListener(el.tagName === 'SELECT' || el.type === 'checkbox' ? 'change' : 'input', () => { label(k); if (k === 'speed') return; stop(); newShot(); });
  });
  $('sl-group').onchange = () => drawTimeline();
  $('sl-d').onchange =() => { setDistance(+$('sl-d').value); label('maxh'); stop(); newShot(); };

  const presets = {
    single: { sel: 'centre', f: 0.14, dur: 1500, td: 800, type: 'steady', prop: false, tn: 300 },
    allIndep: { sel: 'all', f: 0.06, dur: 6000, td: 20000, type: 'ou', tc: 2000, corr: 'indep', prop: false, tn: 300 },
    allCommon: { sel: 'all', f: 0.06, dur: 6000, td: 20000, type: 'ou', tc: 2000, corr: 'common', prop: false, tn: 300 },
    spread: { sel: 'centre', f: 0.25, dur: 2500, td: 2000, type: 'steady', prop: true, hop: 400, keep: 0.8, maxh: 2, tn: 300 },
    fast: { reset: 40, h: 10, cnot: 30, ro: 100, delay: 50, T: 300 }
  };
  document.querySelectorAll('[data-preset]').forEach(b => b.onclick = () => {
    const pr = presets[b.dataset.preset];
    Object.entries(pr).forEach(([k, v]) => {
      if (k === 'sel') { sel = sel.map(() => v === 'all'); if (v === 'centre') sel[Math.floor(D / 2) * D + Math.floor(D / 2)] = true; return; }
      const el = $(ids[k]); if (el.type === 'checkbox') el.checked = v; else el.value = v; label(k);
    });
    drawPicker(); stop(); newShot();
  });
  $('sl-play').onclick = () => { if (t >= p.N - 1) t = 0; playing = !playing; $('sl-play').textContent = playing ? 'Pause' : 'Play'; };
  $('sl-new').onclick = () => { stop(); newShot(); };
  $('sl-end').onclick = () => { stop(); t = p.N - 1; render(); };
  $('sl-scrub').oninput = () => { stop(); t = +$('sl-scrub').value; render(); };
  $('sl-run').onclick = () => {
    const n = SIM.readCount('sl-n', 'sl-err', 10, 20000); if (n === null) return;
    stop(); $('sl-stats').innerHTML = `<p class="note">Running ${n.toLocaleString()} shots…</p>`;
    setTimeout(() => runStats(n), 20);
  };

  setDistance(3); label('maxh');
  newShot();
  requestAnimationFrame(ts => { last = ts; loop(ts); });

  // Exposed for automated tests.
  window.SLAB = { P, shot, env, decodeRound, lattice: () => L, current: () => ({ p, cur, L, D, q: +$('ou-q').value }), setSel: a => { sel = a.slice(); selChanged(); }, getSel: () => sel.slice() };
})();

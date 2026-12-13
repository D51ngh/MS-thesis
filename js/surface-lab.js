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
    tn: 'sl-tn', dur: 'sl-dur', td: 'sl-td', f: 'sl-f', type: 'sl-type', tc: 'sl-tc', corr: 'sl-corr', ancdrift: 'sl-ancdrift',
    prop: 'sl-prop', hop: 'sl-hop', keep: 'sl-keep', maxh: 'sl-maxh',
    reset: 'sl-reset', h: 'sl-h', cnot: 'sl-cnot', ro: 'sl-ro', delay: 'sl-delay', T: 'sl-T', speed: 'sl-speed',
    pm: 'sl-pm', p2: 'sl-p2', p1: 'sl-p1', T2: 'sl-T2', hook: 'sl-hook'
  };
  // Hardware error rates, entered in percent. Defaults: Google Willow (spec sheet, 2024):
  // measurement 0.77% (reset is counted inside it), two-qubit gate 0.33%, single-qubit gate 0.035%.
  // Idle dephasing: T2 in µs (Willow, CPMG: 89 µs; 0 = off). Hook errors: on/off (they use the CNOT error rate).
  const ERR_KEYS = ['pm', 'p2', 'p1'];
  const WILLOW = { pm: 0.77, p2: 0.33, p1: 0.035, T2: 89, hook: true };
  const units = { tn: ' ns', dur: ' ns', tc: ' ns', hop: ' ns', reset: ' ns', h: ' ns', cnot: ' ns', ro: ' ns', delay: ' ns', T: ' ns', speed: ' ns/s' };

  function P() {
    const v = k => $(ids[k]).type === 'checkbox' ? $(ids[k]).checked : $(ids[k]).value;
    const p = {
      d: D, tn: +v('tn'), dur: +v('dur'), td: +v('td'), fMHz: +v('f'), type: v('type'), tc: +v('tc'), corr: v('corr'),
      prop: v('prop'), hop: +v('hop'), keep: +v('keep'), maxh: +v('maxh'),
      reset: +v('reset'), h: +v('h'), cnot: +v('cnot'), ro: +v('ro'), delay: +v('delay'), Tset: +v('T')
    };
    ERR_KEYS.forEach(k => { const x = Number(v(k)) / 100; p[k] = isFinite(x) ? Math.min(0.5, Math.max(0, x)) : 0; });
    { const t2 = Number(v('T2')); p.T2 = isFinite(t2) && t2 > 0 ? t2 : 0; }
    p.hook = !!v('hook');
    p.ancDrift = !!v('ancdrift');
    hwErrors(p);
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
  // Hardware errors per round, from the gate and measurement error rates (p.pm, p.p2, p.p1).
  // Each gate is followed by depolarizing noise. Only the Z-type part matters here, because only
  // X checks are simulated (they see Z errors):
  //   CNOT (two-qubit, p2): Z or Y on a given qubit is 8 of the 15 Paulis → 8·p2/15 per qubit.
  //   H (single-qubit, p1): the 2 of 3 Paulis that flip the ancilla's result → 2·p1/3.
  // Data qubit q gets an extra Z error with qD[q] = 1 − (1 − 8p2/15)^(CNOTs on q per round, X and Z checks).
  // X check i reports the wrong value with qM[i] = 1 − (1 − pm)(1 − 2p1/3)²(1 − 8p2/15)^(its CNOTs).
  //
  // Idle dephasing: a data qubit is idle for the whole round except its four CNOT layers, tIdle = T − 4·t_CNOT.
  // Pure dephasing for that time gives a Z error with pI = (1 − e^(−tIdle/T2))/2, added to qD.
  //
  // Hook errors: a Z check's ancilla is the target of its four CNOTs (order NW, SW, NE, SE). A Z (or Y) on the
  // ancilla right after CNOT k (8·p2/15) is copied back onto the data qubits of CNOTs k+1 … 4 (phase kickback).
  // After CNOT 1 that is three qubits (the same as one, times the Z stabilizer), after CNOT 2 a vertical pair
  // (NE, SE), after CNOT 3 one qubit. All are placed at the sample time of that round, like the other errors.
  function hwErrors(p) {
    const nq = D * D, c2 = 8 * p.p2 / 15, h1 = 2 * p.p1 / 3;
    p.nCnot = Array(nq).fill(0);
    L.anc.forEach(a => a.qs.forEach(q => p.nCnot[q]++));
    p.tIdle = Math.max(0, Math.max(p.Tset, cycleMin(p)) - 4 * p.cnot);
    p.pI = p.T2 > 0 ? (1 - Math.exp(-p.tIdle / (p.T2 * 1000))) / 2 : 0;
    p.qD = p.nCnot.map(n => 1 - Math.pow(1 - c2, n) * (1 - p.pI));
    p.qM = L.X.map(a => 1 - (1 - p.pm) * Math.pow(1 - h1, 2) * Math.pow(1 - c2, a.qs.length));
    p.pHook = p.hook ? c2 : 0;
    // Hook faults: for each Z check and k = 1, 2, 3, the data qubits hit.
    p.hooks = [];
    if (p.pHook > 0) L.Z.forEach(a => { for (let k = 0; k < 3; k++) { const qs = a.steps.slice(k + 1).filter(q => q >= 0); if (qs.length) p.hooks.push({ z: a.name, k: k + 1, qs }); } });
    p.anyD = p.qD.some(x => x > 0) || p.hooks.length > 0;
    p.st = p.pm > 0 || p.p2 > 0 || p.p1 > 0 || p.ancDrift;   // space-time decoding needed once readouts can be wrong
    if (p.st || p.anyD) decoderWeights(p);
  }
  // Shortest cycle that fits the operations (same sum as in P()).
  const cycleMin = p => p.reset + 2 * p.h + 4 * p.cnot + p.ro;

  // Edge weights for the space-time decoder: w = ln((1 − P)/P) for the chance P of the error the edge stands for,
  // scaled by 100 and rounded so the matching is exact. A data-qubit edge uses that qubit's gate-error chance qD[q];
  // a time edge (a wrong readout) uses the mean wrong-readout chance. P is at least 0.1%, because the drift
  // adds data errors that the decoder is not told about.
  const wOf = P => { const x = Math.min(0.5, Math.max(1e-3, P)); return Math.max(1, Math.round(100 * Math.log((1 - x) / x))); };
  function decoderWeights(p) {
    const nx = L.X.length, B = L.B, nq = D * D;
    p.wq = p.qD.map(wOf);
    p.wT = wOf(p.qM.reduce((a, b) => a + b, 0) / nx);
    p.wH = wOf(p.pHook);
    // Decoding graph: one edge per data qubit, plus one per hook fault whose X syndrome differs from the
    // single-qubit edges (a hook pair is an edge between the checks it flips). Edge = [to, weight, qs].
    const adj = Array.from({ length: nx + 1 }, () => []);
    const addEdge = (a, b, w, qs) => { adj[a].push([b, w, qs]); adj[b].push([a, w, qs]); };
    for (let q = 0; q < nq; q++) {
      const xs = L.xOf[q], b = xs.length === 2 ? xs[1] : B;
      if (!xs.length) continue;
      addEdge(xs[0], b, p.wq[q], [q]);
    }
    p.hookEdges = [];
    for (const hk of p.hooks) {
      const odd = [];
      for (let i = 0; i < nx; i++) { let par = 0; for (const q of L.X[i].qs) if (hk.qs.includes(q)) par ^= 1; if (par) odd.push(i); }
      hk.ends = null;
      if (odd.length === 0 || odd.length > 2) continue;
      const a = odd[0], b = odd.length === 2 ? odd[1] : B;
      hk.ends = [a, b];                         // the detections this hook makes: two checks, or one check + boundary
      addEdge(a, b, p.wH, hk.qs); p.hookEdges.push({ a, b, qs: hk.qs });
    }
    p.Dw = []; p.Pw = [];
    for (let s0 = 0; s0 < nx; s0++) {
      const dd = Array(nx + 1).fill(Infinity), par = Array(nx + 1).fill(null), done = Array(nx + 1).fill(false);
      dd[s0] = 0;
      for (;;) {
        let u = -1; for (let v = 0; v <= nx; v++) if (!done[v] && dd[v] < Infinity && (u < 0 || dd[v] < dd[u])) u = v;
        if (u < 0) break;
        done[u] = true; if (u === B) continue;               // paths never pass through the boundary
        for (const [v, w, qs] of adj[u]) if (dd[u] + w < dd[v]) { dd[v] = dd[u] + w; par[v] = [u, qs]; }
      }
      p.Dw[s0] = dd; p.Pw[s0] = [];
      for (let t = 0; t <= nx; t++) {
        const nodes = [t], via = [], corr = new Uint8Array(nq); let v = t;
        while (v !== s0 && par[v]) { via.unshift(par[v][1][0]); for (const q of par[v][1]) corr[q] ^= 1; v = par[v][0]; nodes.unshift(v); }
        const qs = []; for (let q = 0; q < nq; q++) if (corr[q]) qs.push(q);
        p.Pw[s0][t] = { nodes, qs, via };
      }
    }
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

  // ---------------- space-time MWPM (used when readouts can be wrong) ----------------
  // Detection events are nodes (check i, layer t). Layers 0 … r are the measured rounds; layer r + 1 is the
  // final readout of the data qubits, which closes the history (it compares the true parity with the last
  // measured one, so it fires exactly where round r's readout was wrong). Edge weights are uniform:
  // one step per data qubit between two checks, one step per round on the same check (a measurement
  // error), and dist(i, boundary) to the left/right boundary. Two events can also both go to the boundary.
  // Weights are log-likelihoods of the hardware errors (decoderWeights): p.wq per data qubit, p.wT per round.
  // Exact minimum-weight perfect matching (SLMATCH). Returns the pairs and the Z correction.
  function decodeST(evs, p) {
    const nq = D * D, k = evs.length, corr = new Uint8Array(nq), pairs = [], tl = [];
    if (!k) return { pairs, corr, tl };
    const B = L.B, dB = e => p.Dw[e[0]][B];
    const dST = (a, b) => p.Dw[a[0]][b[0]] + p.wT * Math.abs(a[1] - b[1]);
    const n = k + (k & 1), c = Array.from({ length: n }, () => new Array(n).fill(0));
    for (let a = 0; a < k; a++) for (let b = a + 1; b < k; b++) c[a][b] = c[b][a] = Math.min(dST(evs[a], evs[b]), dB(evs[a]) + dB(evs[b]));
    if (k & 1) for (let a = 0; a < k; a++) c[a][k] = c[k][a] = dB(evs[a]);
    const mate = SLMATCH.minCostPerfectMatching(n, c);
    const toB = e => { const P = p.Pw[e[0]][B]; pairs.push({ a: e[0], b: B, ta: e[1], tb: e[1], nodes: P.nodes, qs: P.qs, via: P.via }); for (const q of P.qs) corr[q] ^= 1; };
    for (let a = 0; a < k; a++) {
      const b = mate[a];
      if (b < a && b !== -1) continue;
      if (b === k) { toB(evs[a]); continue; }
      const ea = evs[a], eb = evs[b];
      if (dST(ea, eb) <= dB(ea) + dB(eb)) {
        if (ea[0] === eb[0]) { tl.push({ i: ea[0], t1: Math.min(ea[1], eb[1]), t2: Math.max(ea[1], eb[1]) }); continue; }
        const P = p.Pw[ea[0]][eb[0]];
        pairs.push({ a: ea[0], b: eb[0], ta: ea[1], tb: eb[1], nodes: P.nodes, qs: P.qs, via: P.via });
        for (const q of P.qs) corr[q] ^= 1;
      } else { toB(ea); toB(eb); }
    }
    return { pairs, corr, tl };
  }

  // ---------------- drift on the ancillas ----------------
  // With "Drift also on the ancillas", every ancilla gets the same kind of frequency drift as the data qubits
  // (same strength f, memory τc, onset, duration and decay; independent per ancilla, or one shared fluctuation in
  // common mode). What the drift does depends on the check type:
  //  X check: its ancilla sits in the X basis from the end of the first H to the end of CNOT layer 4. A phase θ
  //   picked up there turns the readout with P = sin²(θ/2): a readout error that, with long memory, repeats over
  //   several rounds (streaky readout errors).
  //  Z check: its ancilla is the target of the CNOTs; a Z on it after CNOT k is copied onto the data qubits of the
  //   remaining CNOTs (as for hook errors). The phase picked up between the end of CNOT k and the end of CNOT k+1
  //   (k = 1, 2, 3) gives that kick with P = sin²(θ/2).
  // The ancilla is reset every round, so its phase starts again from zero; the drift itself keeps its memory.
  // Returns phX[i][r] (X checks) and phZ[j][r * 3 + k − 1] (Z checks).
  function ancPhases(p) {
    const S = p.s, T = p.T, a0 = S.h1[1], b = [S.cnot[0][1], S.cnot[1][1], S.cnot[2][1], S.cnot[3][1]];
    const ou = p.type === 'ou', g = ou ? Math.max(1, Math.min(10, Math.floor(p.tc / 20))) : 5;
    const env = t => (t < p.tn || t >= p.tn + p.dur) ? 0 : (p.noDecay ? 1 : Math.exp(-(t - p.tn) / p.td));
    const seq = () => {                                       // one ancilla's phases: [X window per round, then 3 Z segments per round]
      const out = new Float64Array(NR * 4);
      let x = ou ? randn() : 1, tPrev = 0;
      for (let r = 0; r < NR; r++) {
        for (let t = r * T + a0; t < r * T + b[3]; t += g) {
          if (ou && t > tPrev) { const a = Math.exp(-(t - tPrev) / p.tc); x = a * x + Math.sqrt(1 - a * a) * randn(); tPrev = t; }
          const dt = Math.min(g, r * T + b[3] - t), ph = p.A * env(t + dt / 2) * x * dt, tl = t - r * T;
          out[r * 4] += ph;
          if (tl >= b[0]) out[r * 4 + 1 + (tl < b[1] ? 0 : tl < b[2] ? 1 : 2)] += ph;
        }
      }
      return out;
    };
    const nx = L.X.length, nz = L.Z.length;
    if (!ou && p.ancSteady) return p.ancSteady;               // steady drift: the same every shot
    const shared = p.corr === 'common' || !ou ? seq() : null;
    const phX = [], phZ = [];
    for (let i = 0; i < nx; i++) { const o = shared || seq(); phX.push(Float64Array.from({ length: NR }, (_, r) => o[r * 4])); }
    for (let j = 0; j < nz; j++) { const o = shared || seq(); phZ.push(Float64Array.from({ length: NR * 3 }, (_, k) => o[Math.floor(k / 3) * 4 + 1 + k % 3])); }
    const res = { phX, phZ };
    if (!ou) p.ancSteady = res;
    return res;
  }

  // ---------------- did the decoder spot the hidden errors? ----------------
  // The simulation knows every hidden error, so the final space-time decode can be checked against it.
  //  Wrong readout of check i in round r: its detections are (i, r) and (i, r + 1). The decoder read it right
  //  if it paired exactly those two in time (a bad readout). A time pair the decoder made with no wrong readout
  //  behind it is a false alarm.
  //  Hook fault in round r: it flips the checks in hk.ends (two checks, or one check + boundary). The decoder
  //  spotted it if it paired exactly those detections in round r.
  // A miss is not always a logical error: the decoder may pick a different but equivalent correction.
  function compareTruth(m, merr, hookHits, p) {
    const nx = L.X.length, flag = Array.from({ length: NR }, () => new Uint8Array(nx));
    let mTP = 0, mMiss = 0, mFA = 0, mOther = 0, hN = 0, hTP = 0;
    for (const x of m.tl) {
      if (x.t2 === x.t1 + 1 && x.t1 < NR) {
        flag[x.t1][x.i] = 1;
        if (merr[x.t1][x.i]) mTP++; else mFA++;
      } else mOther++;                           // paired over several rounds
    }
    for (let r = 0; r < NR; r++) for (let i = 0; i < nx; i++) if (merr[r][i] && !flag[r][i]) mMiss++;
    const hookFound = [];
    for (const h of hookHits) {
      const hk = p.hooks[h.j]; if (!hk.ends) continue;
      hN++;
      const [a, b] = hk.ends;
      const ok = m.pairs.some(x => x.ta === h.r && x.tb === h.r && ((x.a === a && x.b === b) || (x.a === b && x.b === a)));
      if (ok) hTP++;
      hookFound.push({ r: h.r, j: h.j, ok });
    }
    return { mTP, mMiss, mFA, mOther, hN, hTP, flag, hookFound, missed: mMiss + (hN - hTP) > 0 };
  }

  // Phase only matters at the sample times, so each qubit's cumulative phase Θ(t) is computed once
  // and every round is handled as an event:
  //   Δθ_r = Θ(sample_r) − Θ(sample_{r−1}) → Z error with P = sin²(Δθ_r/2) at readout → X syndromes.
  function shot(p, record, wantTrace) {
    const N = p.N, nq = p.d * p.d, act = p.active, XA = L.X, nx = XA.length, S = p.s, T = p.T;
    // theta[q]: full per-ns Θ (animation and steady noise); thS[q][r]: Θ at round r's sample time.
    const theta = [], thS = [], shiftC = p.maxH * p.hop + 1;
    let traces = null;
    if (p.type !== 'ou') for (const q of act) theta[q] = p.theta[q];
    else if (record) {
      if (p.corr === 'common') { const xi = ou(N + shiftC + 1, p.tc); for (const q of act) theta[q] = integrate(p, q, xi, shiftC - p.hq[q] * p.hop); }
      else for (const q of act) { const w = p.win[q]; theta[q] = integrate(p, q, ou(w.t1 - w.t0, p.tc), -w.t0); }
    } else {
      const step = ouStep(p);
      // wantTrace: keep each qubit's coarse OU samples, so the drift δω(t) of this exact shot can be redrawn
      if (wantTrace) traces = { step };
      if (p.corr === 'common') { const c = coarseOU(N + shiftC + 1, p.tc, step); for (const q of act) { const off = shiftC - p.hq[q] * p.hop; thS[q] = fastTheta(p, q, c, off, step); if (traces) traces[q] = { c, off }; } }
      else for (const q of act) { const w = p.win[q], c = coarseOU(Math.max(0, w.t1 - w.t0), p.tc, step); thS[q] = fastTheta(p, q, c, -w.t0, step); if (traces) traces[q] = { c, off: -w.t0 }; }
    }
    for (const q of act) if (!thS[q]) { thS[q] = new Float64Array(NR); for (let r = 0; r < NR; r++) thS[q][r] = theta[q][r * T + p.sTc[q]]; }
    const base = new Uint8Array(nq), prevS = new Float64Array(nq);
    const s = [], d = [], flips = [], gflips = [], dflips = [], merr = [], phases = [], sampled = [], dec = [], logical = [], corrTot = new Uint8Array(nq);
    const evs = [];                                 // space-time detection events [check, round] so far
    let first = null, prev = new Uint8Array(nx), nM = 0, nG = 0, nH = 0, nDr = 0, nGt = 0, nId = 0, nHq = 0, nAM = 0, nAZ = 0;
    const anc = p.ancDrift ? ancPhases(p) : null;
    const hookHits = [];                            // hidden: hook faults that fired, {round, hook index}
    let check = null;                               // truth vs decoder, from the final space-time decode
    for (let r = 0; r < NR; r++) {
      const f = new Uint8Array(nq), g = new Uint8Array(nq), ph = new Float32Array(nq), at = new Float64Array(nq);
      for (const q of act) {
        const th = thS[q][r], dth = th - prevS[q];
        at[q] = th; ph[q] = dth; prevS[q] = th;
        if (dth && Math.random() < SIM.pFlip(dth)) { f[q] = 1; nDr++; }
      }
      const df = f.slice();                         // drift-only Z errors this round (hidden; for the memory analysis)
      // Hardware Z errors on any data qubit (not only the noisy ones), lumped at its sample time:
      // gate errors and idle dephasing (qD), then hook errors from the Z-check ancillas.
      if (p.anyD || anc) {
        // One draw per qubit; the part below pI is counted as idle dephasing, the rest as gate error (for the error budget).
        for (let q = 0; q < nq; q++) { const u = Math.random(); if (p.qD[q] && u < p.qD[q]) { g[q] ^= 1; if (u < p.pI) nId++; else nGt++; } }
        p.hooks.forEach((hk, j) => { if (Math.random() < p.pHook) { nH++; nHq += hk.qs.length; hookHits.push({ r, j }); for (const q of hk.qs) g[q] ^= 1; } });
        if (anc) L.Z.forEach((a, j) => { for (let k = 1; k <= 3; k++) { const th = anc.phZ[j][r * 3 + k - 1]; if (th && Math.random() < SIM.pFlip(th)) { const qs = a.steps.slice(k).filter(q => q >= 0); nAZ += qs.length; for (const q of qs) g[q] ^= 1; } } });
        for (let q = 0; q < nq; q++) if (g[q]) { f[q] ^= 1; nG++; }
      }
      const bits = new Uint8Array(nx), dd = new Uint8Array(nx), me = new Uint8Array(nx), any = [];
      for (let i = 0; i < nx; i++) {
        let par = 0; for (const q of XA[i].qs) par ^= base[q] ^ f[q];
        // Readout error (measurement/reset, H and CNOT errors on the ancilla): the reported value is wrong.
        if (p.st && Math.random() < p.qM[i]) me[i] = 1;
        // Drift on this X check's ancilla turns its readout (a time-correlated readout error).
        if (anc) { const th = anc.phX[i][r]; if (th && Math.random() < SIM.pFlip(th)) { me[i] ^= 1; nAM++; } }
        if (me[i]) nM++;
        bits[i] = par ^ me[i]; dd[i] = bits[i] ^ prev[i];
        if (dd[i]) { any.push(i); evs.push([i, r]); }
      }
      for (let q = 0; q < nq; q++) base[q] ^= f[q];
      s.push(bits); d.push(dd); flips.push(f); gflips.push(g); dflips.push(df); merr.push(me); phases.push(ph); sampled.push(at); prev = bits;
      // Latency counts detections that arrive after the noise starts (earlier ones are false alarms).
      if (any.length && !first && r * T + S.res >= p.tn) first = { r: r + 1, t: r * T + S.res, a: any };
      let m, cq = [];
      if (!p.st) {
        // No readout errors: every Z error shows up in its own round, so MWPM round by round is exact.
        m = decodeRound(dd);
        for (let q = 0; q < nq; q++) if (m.corr[q]) { corrTot[q] ^= 1; cq.push(q); }
      } else {
        // Space-time MWPM of everything so far, closed by a final readout after this round.
        // Round r's frame is that decoder's answer if the experiment stopped here.
        const closing = [];
        for (let i = 0; i < nx; i++) if (me[i]) closing.push([i, r + 1]);
        m = decodeST(evs.concat(closing), p);
        for (let q = 0; q < nq; q++) if (m.corr[q] !== corrTot[q]) { corrTot[q] = m.corr[q]; cq.push(q); }
      }
      if (p.st && r === NR - 1) check = compareTruth(m, merr, hookHits, p);
      let lg = 0; for (const q of L.logQ) lg ^= base[q] ^ corrTot[q];
      const shownPairs = record ? (p.st ? m.pairs.filter(x => Math.max(x.ta, x.tb) >= r) : m.pairs) : null;
      dec.push({ pairs: shownPairs, cq, tl: record && p.st ? m.tl.filter(x => x.t2 >= r) : null }); logical.push(lg);
    }
    let ang = null, dw = null;
    if (record) {
      // Per-ns picture for the animation: angle = (Z errors so far)·π + phase since the last reset.
      ang = new Float32Array(nq * N); dw = new Float32Array(nq * N);
      for (let q = 0; q < nq; q++) {
        const th = theta[q]; let b = 0, ref = 0, r = 0;
        if (!th && !flips.some(f => f[q])) continue;          // quiet qubit: stays at 0
        for (let t = 0; t < N; t++) {
          // Readout of round r is applied after ns r·T + meas − 1.
          while (r < NR && t >= r * T + S.meas) { b ^= flips[r][q]; ref = sampled[r][q]; r++; }
          ang[q * N + t] = b * Math.PI + (th ? th[t + 1] - ref : 0);
          dw[q * N + t] = th ? th[t + 1] - th[t] : 0;
        }
      }
    }
    return { s, d, flips, gflips, dflips, merr, nM, nG, nH, src: [nDr, nGt, nId, nHq, nAM, nAZ], hookHits, check, phases, sampled, traces, first, ang, dw, dec, logical, fail: logical[NR - 1] };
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
        const hop = (m.via || m.qs)[k - 1];
        if (k > 0) pts.push(G.pos(hop));
        if (nd !== L.B) pts.push(G.center(L.X[nd]));
        else { const [x, y] = G.pos(hop); pts.push([x + (hop % D === 0 ? -1 : 1) * G.S * 0.5, y]); }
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
      if (o.mflag && xi >= 0 && o.mflag.has(xi)) h += T_(cx, cy - rr - 5, 'readout error', { s: D === 3 ? 10 : 8.5, c: 'var(--teal)', w: 700 });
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
    const mflag = dr && dr.tl ? new Set(dr.tl.map(x => x.i)) : null;
    const { h, W, H } = latticeSVG({ mode: 'live', ti, step: step >= 0 ? step : null, fired, match: dr ? dr.pairs : null, corr: dr ? new Set(dr.cq) : null, mflag, footer: `round ${Math.min(r + 1, NR)} of ${NR} · t = ${ti} ns · ${phaseText(tc)}` });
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
    if (S.res <= p.T) g += `<line x1="${X(S.res)}" y1="22" x2="${X(S.res)}" y2="56" stroke="var(--teal)" stroke-width="2"/>` + T_(X(S.res), 68, 'result at decoder', { s: 10.5, c: 'var(--teal)' });
    else g += T_(Wb - 10, 68, `result at decoder ${S.res - p.T} ns into the next cycle`, { a: 'end', s: 10.5, c: 'var(--teal)' });
    g += `<line x1="${X(tc)}" y1="22" x2="${X(tc)}" y2="56" stroke="var(--text)" stroke-width="2"/>`;
    $('sl-sched').innerHTML = g;
    $('sl-scrub').max = p.N - 1; $('sl-scrub').value = ti;
  }

  // Rows that put the decoder's reading next to the hidden truth: its bad-readout calls (✓ = there really was one,
  // ✗ = false alarm) and the hidden hook faults (✓ = the decoder paired that hook's detections).
  function truthRows(rec, fs, dash) {
    const c = rec.check, nx = L.X.length;
    const dec = r => { const out = []; for (let i = 0; i < nx; i++) if (c.flag[r][i]) out.push(`${L.X[i].name} ${rec.merr[r][i] ? '<span style="color:var(--teal)">✓</span>' : '<span style="color:var(--coral-dark)">✗</span>'}`); return out.join(' ') || dash; };
    const hk = r => c.hookFound.filter(h => h.r === r).map(h => { const H = p.hooks[h.j]; return `${H.z} after C${H.k} ${h.ok ? '<span style="color:var(--teal)">✓</span>' : '<span style="color:var(--coral-dark)">✗</span>'}`; }).join(' ') || dash;
    let h = `<tr><td style="color:var(--teal)">Decoder: readout error</td>${rec.merr.map((_, r) => `<td style="font-size:${fs}px">${dec(r)}</td>`).join('')}</tr>`;
    if (rec.hookHits && rec.hookHits.length) h += `<tr><td>Hook faults <span class="note">(hidden)</span></td>${rec.merr.map((_, r) => `<td style="font-size:${fs}px">${hk(r)}</td>`).join('')}</tr>`;
    return h;
  }
  function drawDetGrid() {
    const nx = L.X.length;
    let rows = '';
    for (let i = 0; i < nx; i++) rows += `<tr><td>${L.X[i].name} <span class="note">(${L.X[i].qs.map(q => 'D' + (q + 1)).join(' ')})</span></td>${cur.d.map(dd => dd[i] ? '<td class="hit">●</td>' : '<td>·</td>').join('')}</tr>`;
    if (p.st) rows += `<tr><td>Readout errors <span class="note">(hidden)</span></td>${cur.merr.map(me => `<td style="font-size:11px">${[...me].map((v, i) => v ? L.X[i].name : null).filter(Boolean).join(' ') || '·'}</td>`).join('')}</tr>`;
    if (p.st && cur.check) rows += truthRows(cur, 11, '·');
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
      : 'Each stabilizer (X, Z) with its data qubits below it. Orange: drift on the data qubits; ● = detection event';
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
        // Hidden: rounds where this check's readout was wrong.
        if (cur.merr) for (let k = 0; k < NR; k++) if (cur.merr[k][r.i]) {
          const x = X(Math.min(p.N - 1, k * p.T + p.s.meas));
          h += T_(x - 4, r.y + 4, 'readout error', { a: 'end', s: 9, w: 700, c: 'var(--purple)' });
        }
      } else h += T_((Lx + Rr) / 2, r.y + 4, 'Z stabilizer: does not fire (phase errors only)', { s: 10, c: 'var(--text2)' });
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
        if (fl) h += T_(X(r * p.T + p.s.meas), y + (D === 3 ? 14 : 9), cur.gflips && cur.gflips[r][q] ? 'hw' : 'flip', { s: D === 3 ? 10 : 8.5, c: 'var(--coral-dark)', w: 700 });
      });
    }
    h += `<line x1="${X(p.tn)}" y1="24" x2="${X(p.tn)}" y2="${bottom}" stroke="var(--coral)" stroke-dasharray="4 4"/>` + T_(X(p.tn), bottom + 14, 'drift onset', { s: 11, c: 'var(--coral-dark)' });
    h += `<line x1="${X(t)}" y1="24" x2="${X(t)}" y2="${bottom}" stroke="var(--text)" stroke-width="1.5"/>`;
    [0, 0.25, 0.5, 0.75, 1].forEach(f => h += T_(X(f * p.N), bottom + 28, Math.round(f * p.N / 1000 * 10) / 10 + ' µs', { s: 10.5, c: 'var(--muted)' }));
    const svg = $('sl-time'); svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.innerHTML = h;
  }

  function noiseText() {
    const n = sel.filter(Boolean).length, names = sel.map((v, q) => v ? 'D' + (q + 1) : null).filter(Boolean);
    const who = n === 0 ? 'no qubit' : n === D * D ? `all ${n} data qubits` : names.join(', ');
    const spread = p.prop && p.active.length > n ? `; spreads to ${p.active.length - n} more (${p.hop} ns, ${Math.round(p.keep * 100)}% per hop, ≤ ${p.maxh} hops)` : '';
    const idle = p.T2 > 0 ? `idle T2 = ${p.T2} µs over ${p.tIdle} ns (${pct(p.pI)})` : 'no idle dephasing';
    const hk = p.hooks.length ? `hook errors ${pct(p.pHook)} per Z-check step` : 'no hook errors';
    const hw = p.st || p.anyD ? `<br><b>Hardware errors:</b> readout ${pct(p.pm)}, CNOT ${pct(p.p2)}, H ${pct(p.p1)}, ${idle}, ${hk} → per round: data Z error up to ${pct(Math.max(...p.qD))}, readout error up to ${pct(Math.max(...p.qM))}. ${p.st ? 'Space-time MWPM.' : 'MWPM per round.'}` : '<br><b>Hardware errors:</b> none (perfect gates, readout and idle).';
    return `<b>Drift:</b> ${Math.round(p.fMHz * 1000)} kHz on ${who}${p.ancDrift ? ' and every ancilla' : ''}, ${p.tn}–${p.tn + p.dur} ns${p.noDecay ? ', no decay' : `, t<sub>d</sub> = ${p.td} ns`}${p.type === 'ou' ? `, OU (τc = ${p.tc} ns, ${p.corr === 'common' ? 'common-mode' : 'independent'})` : ', steady'}${spread}.${hw}`;
  }
  const pct = x => (100 * x).toFixed(x < 0.001 ? 3 : 2) + '%';
  function summary() {
    const parts = [noiseText()];
    if (cur.first && cur.first.t <= t + 1) parts.push(`<b>This shot:</b> first detection in round ${cur.first.r} by ${cur.first.a.map(i => L.X[i].name).join(', ')}, result at ${cur.first.t} ns. <b>Latency: ${cur.first.t - p.tn} ns.</b>`);
    else if (t >= p.N - 1) parts.push('<b>This shot:</b> no detection in 8 rounds.');
    // Decoder status for the latest round whose result has arrived.
    const shown = Math.min(NR - 1, Math.floor((Math.floor(t) - p.s.res) / p.T));
    if (shown >= 0) {
      const dr = cur.dec[shown], nm = i => i === L.B ? 'boundary' : L.X[i].name;
      const lbl = m => p.st ? `${nm(m.a)}(R${m.ta + 1})–${m.b === L.B ? 'boundary' : nm(m.b) + `(R${m.tb + 1})`}` : `${nm(m.a)}–${nm(m.b)}`;
      const tlText = dr.tl && dr.tl.length ? `${dr.pairs.length ? '; ' : ''}matched in time (readout error): ${dr.tl.map(x => `${L.X[x.i].name} R${x.t1 + 1}–${x.t2 === shown + 1 ? 'final' : 'R' + (x.t2 + 1)}`).join(', ')}` : '';
      const what = dr.pairs.length || tlText ? dr.pairs.map(lbl).join(', ') + tlText + ` → ${dr.cq.length ? (p.st ? 'Z fix changes on ' : 'fix Z on ') + dr.cq.map(q => 'D' + (q + 1)).join(', ') : (p.st ? 'Z fix unchanged' : 'fix Z on (cancels)')}` : 'nothing to match';
      const lg = cur.logical[shown];
      parts.push(`<b>MWPM, round ${shown + 1}:</b> ${what}. <b>Logical qubit: ${lg ? '<span style="color:var(--coral-dark)">FLIPPED (logical error)</span>' : '<span style="color:var(--teal)">OK</span>'}</b>`);
    }
    $('sl-ans').innerHTML = parts.join('<br>');
  }
  function render() { drawLive(); drawTimeline(); summary(); }

  // ---------------- many shots ----------------
  let hist = null, selShot = 0, runId = 0;
  // Run SHOTS shots in chunks and summarise them.
  // Seeded random numbers: shot i of a run uses mulberry32(seed + i), so every shot of a run can be regenerated
  // exactly from the run's seed (the Noise characterization tab replays a run's own shots this way).
  const mulberry = seed => () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  function seededShot(pp, seed, record, wantTrace) { const R0 = Math.random; Math.random = mulberry(seed); try { return shot(pp, record, wantTrace); } finally { Math.random = R0; } }
  function computeStats(SHOTS, keepRecs, onProgress, onDone, seedIn) {
    const seed0 = seedIn !== undefined ? seedIn >>> 0 : (Math.floor(Math.random() * 2147483647) >>> 0);
    const id = ++runId, nx = L.X.length, nq = D * D, recs = [];
    const lat = [], byRound = Array(NR).fill(0), evRound = Array(NR).fill(0), ancAny = Array(nx).fill(0), ancEv = Array(nx).fill(0), zRate = Array(nq).fill(0);
    let det = 0, done = 0, fails = 0, zShots = 0, mTot = 0, gTot = 0, hTot = 0;
    const ck = { mTP: 0, mMiss: 0, mFA: 0, mOther: 0, hN: 0, hTP: 0, shotsMiss: 0, failMiss: 0, shotsClean: 0, failClean: 0 };
    // Memory analysis (hidden truth): drift errors per round, the same qubit hit in rounds r and r' (r < r'),
    // run lengths of consecutive rounds hit, and how many rounds until a neighbouring X check fires.
    const act = p.active, dRound = new Float64Array(NR), dJoint = new Float64Array(NR * NR), streak = new Float64Array(NR + 1), delay = new Float64Array(5);
    const logR = Array(NR).fill(0);
    // For the Results tab: detections per (round, check), pair coincidences of detectors (for p_ij),
    // and Z errors by source: drift, gate, idle, hook.
    const K = NR * nx, detRC = new Float64Array(K), pair = new Float64Array(K * K), src = [0, 0, 0, 0, 0, 0];
    const chunk = () => {
      if (id !== runId) return;
      const end = Math.min(SHOTS, done + 100);
      for (; done < end; done++) {
        const o = seededShot(p, seed0 + done, false);
        const seen = new Uint8Array(nx);
        const evk = [];
        o.d.forEach((dd, r) => { let n = 0; for (let i = 0; i < nx; i++) if (dd[i]) { n++; ancEv[i]++; seen[i] = 1; evk.push(r * nx + i); } if (n) byRound[r]++; evRound[r] += n; });
        for (let a = 0; a < evk.length; a++) { detRC[evk[a]]++; for (let b = a + 1; b < evk.length; b++) pair[evk[a] * K + evk[b]]++; }
        for (let k = 0; k < 6; k++) src[k] += o.src[k];
        for (const q of act) {
          let run = 0;
          for (let r = 0; r < NR; r++) {
            if (o.dflips[r][q]) {
              dRound[r]++; run++;
              for (let r2 = r + 1; r2 < NR; r2++) if (o.dflips[r2][q]) dJoint[r * NR + r2]++;
              let t = r; while (t < NR && !L.xOf[q].some(i => o.d[t][i])) t++;
              delay[t >= NR ? 4 : Math.min(3, t - r)]++;
            } else if (run) { streak[run]++; run = 0; }
          }
          if (run) streak[run]++;
        }
        seen.forEach((v, i) => ancAny[i] += v);
        o.flips.forEach(f => { for (let q = 0; q < nq; q++) zRate[q] += f[q]; });
        if (o.first) { det++; lat.push(o.first.t - p.tn); }
        if (o.fail) fails++;
        mTot += o.nM; gTot += o.nG; hTot += o.nH;
        if (o.check) {
          ['mTP', 'mMiss', 'mFA', 'mOther', 'hN', 'hTP'].forEach(k => ck[k] += o.check[k]);
          if (o.check.missed) { ck.shotsMiss++; ck.failMiss += o.fail; } else { ck.shotsClean++; ck.failClean += o.fail; }
        }
        o.logical.forEach((l, r) => logR[r] += l);
        if (o.flips.some(f => f.some(v => v))) zShots++;
        if (keepRecs) recs.push(o);
      }
      if (done < SHOTS) { onProgress(done); setTimeout(chunk, 0); return; }
      lat.sort((a, b) => a - b);
      const hist = Array(NR + 1).fill(0);                         // latency histogram, one bin per cycle
      lat.forEach(v => hist[Math.min(NR, Math.floor(v / p.T))]++);
      onDone({
        seed: seed0,
        shots: SHOTS, d: D, rounds: NR, det, fails, zShots,
        latMean: lat.length ? lat.reduce((a, b) => a + b, 0) / lat.length : null, latMed: lat.length ? lat[Math.floor(lat.length / 2)] : null,
        latHistPerCycle: hist, byRound, evRound, logR, ancAny, ancEv, zRate,
        totalEv: ancEv.reduce((a, b) => a + b, 0), totalZ: zRate.reduce((a, b) => a + b, 0),
        mTot, gTot, hTot, check: p.st ? ck : null,
        mem: { nAct: act.length, dRound: Array.from(dRound), dJoint: Array.from(dJoint), streak: Array.from(streak), delay: Array.from(delay) },
        detRC: Array.from(detRC), pairs: sparsePairs(pair, K), src: { drift: src[0], gate: src[1], idle: src[2], hook: src[3], ancRead: src[4], ancKick: src[5] },
        timing: { T: p.T, res: p.s.res, sA: Math.min(...p.sTc), sB: Math.max(...p.sTc), act: p.active.slice(), tn: p.tn, dur: p.dur, td: p.td, noDecay: p.noDecay, type: p.type, tc: p.tc, fMHz: p.fMHz, corr: p.corr, nNoisy: p.active.length + (p.ancDrift ? 1 : 0), ancDrift: p.ancDrift },
        hw: { pm: p.pm, p2: p.p2, p1: p.p1, T2_us: p.T2, hook: p.hook, pIdle: p.pI, decoder: p.st ? 'space-time' : 'per-round' }
      }, recs);
    };
    chunk();
  }
  // Pair counts as [k1, k2, count] for k1 < k2 (only the pairs that occurred), to keep results small.
  function sparsePairs(pair, K) {
    const out = [];
    for (let a = 0; a < K; a++) for (let b = a + 1; b < K; b++) { const c = pair[a * K + b]; if (c) out.push([a, b, c]); }
    return out;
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
  // Draw a summary of a run. banner: optional HTML shown above it.
  function renderStats(S, banner) {
    setTimeout(() => document.dispatchEvent(new CustomEvent('slab:stats', { detail: { S, inputs: getInputs(), from: 'browser' } })), 0);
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
        <div class="stat"><span>Detection events per shot</span><b>${(totalEv / SHOTS).toFixed(2)}</b></div>
        <div class="stat"><span>Z errors per shot (hidden)</span><b>${(totalZ / SHOTS).toFixed(2)}</b>${S.gTot ? `<span>${(S.gTot / SHOTS).toFixed(2)} from hardware (gates and idle${S.hTot ? `; ${(S.hTot / SHOTS).toFixed(3)} from hooks` : ''})</span>` : ''}</div>
        ${S.mTot !== undefined && S.hw && S.hw.decoder === 'space-time' ? `<div class="stat"><span>Readout errors per shot (hidden)</span><b>${(S.mTot / SHOTS).toFixed(2)}</b></div>` : ''}</div>
        <div class="stats">
        <div class="stat" style="background:var(--teal-bg)"><span>Shots with ≥ 1 Z error (physical)</span><b>${(100 * zShots / SHOTS).toFixed(1)}%</b></div>
        <div class="stat" style="background:var(--teal-bg)"><span>Logical error rate after MWPM (8 rounds)</span><b style="color:${fails ? 'var(--coral-dark)' : 'var(--teal)'}">${(100 * fails / SHOTS).toFixed(2)}%</b></div>
        <div class="stat" style="background:var(--teal-bg)"><span>Shots corrected by MWPM</span><b>${zShots ? (100 * (zShots - fails) / zShots).toFixed(1) + '%' : '—'}</b><span>of shots with a Z error</span></div></div>
        ${checkBox(S)}
        <div class="two"><div class="heat"><svg viewBox="0 0 ${heat.W} ${heat.H}">${heat.h}</svg></div>
        <div class="tw"><table class="simple"><tr><th>X check</th><th>Data qubits</th><th>P(fires ≥ 1)</th><th>Events per shot</th></tr>
          ${L.X.map((a, i) => `<tr><td>${a.name}</td><td>${a.qs.map(q => 'D' + (q + 1)).join(' ')}</td><td>${(100 * ancAny[i] / SHOTS).toFixed(1)}%</td><td>${(ancEv[i] / SHOTS).toFixed(3)}</td></tr>`).join('')}</table></div></div>
        <div class="tw"><table class="simple"><tr><th>Round</th>${byRound.map((_, r) => `<th>R${r + 1}</th>`).join('')}</tr>
          <tr><td>Shots with a detection</td>${byRound.map(k => `<td>${(100 * k / SHOTS).toFixed(1)}%</td>`).join('')}</tr>
          <tr><td>Mean events</td>${evRound.map(k => `<td>${(k / SHOTS).toFixed(2)}</td>`).join('')}</tr>
          <tr><td>Logical qubit flipped (after MWPM)</td>${logR.map(k => `<td>${(100 * k / SHOTS).toFixed(2)}%</td>`).join('')}</tr></table></div>
        <p class="note">${SHOTS.toLocaleString()} shots × ${NR} rounds × ${nx} X checks = ${(SHOTS * NR * nx).toLocaleString()} syndrome bits. Latency: time from drift onset to the arrival of the first detection result from any X check. Logical error rate: ${fails.toLocaleString()} failures, standard error ±${(100 * Math.sqrt(Math.max(fails, 1) * (1 - fails / SHOTS)) / SHOTS).toFixed(fails / SHOTS < 0.01 ? 3 : 2)}% (binomial${fails < 100 ? '; fewer than 100 failures, so more shots are needed for a precise rate' : ''}). ${S.hw ? (S.hw.decoder === 'space-time' ? `Hardware errors: readout ${pct(S.hw.pm)}, CNOT ${pct(S.hw.p2)}, H ${pct(S.hw.p1)}${S.hw.T2_us ? `, idle T2 = ${S.hw.T2_us} µs (${pct(S.hw.pIdle)} per round)` : ', no idle dephasing'}${S.hw.hook ? ', hook errors on' : ', hook errors off'}; space-time MWPM.` : (S.hw.T2_us ? `Idle dephasing only (T2 = ${S.hw.T2_us} µs, ${pct(S.hw.pIdle)} per round); MWPM per round.` : 'No hardware errors; MWPM per round.')) : ''}</p>`;
    }
  }

  // "Did the decoder spot the hidden errors?": truth vs the decoder's reading, for a run's summary S.
  function checkBox(S) {
    const c = S.check; if (!c) return '';
    const N = S.shots, mAll = c.mTP + c.mMiss, pc = (a, b) => b ? (100 * a / b).toFixed(1) + '%' : '—';
    const rate = (f, n) => n ? `${(100 * f / n).toFixed(2)}%` : '—';
    if (!mAll && !c.hN && !c.mFA) return '';
    return `<div class="caption" style="margin:10px 0">
      <b>Decoder diagnostics</b> <span class="note">(compared with the recorded errors after the final decoding)</span>
      <div class="tw"><table class="simple" style="margin-top:6px"><tr><th>Error type</th><th>Occurred</th><th>Identified</th><th>Missed</th><th>Notes</th></tr>
      <tr><td>Readout error</td><td>${mAll.toLocaleString()} <span class="note">(${(mAll / N).toFixed(2)} / shot)</span></td>
        <td><b>${pc(c.mTP, mAll)}</b> <span class="note">matched in time at the correct stabilizer and round</span></td>
        <td>${pc(c.mMiss, mAll)} <span class="note">attributed to data qubits</span></td>
        <td>${c.mFA.toLocaleString()} false alarms (${(1000 * c.mFA / N).toFixed(1)} per 1,000 shots)${c.mOther ? `, ${c.mOther.toLocaleString()} time-like matches spanning several rounds` : ''}</td></tr>
      <tr><td>Hook fault</td><td>${c.hN.toLocaleString()} <span class="note">(${(c.hN / N).toFixed(3)} / shot)</span></td>
        <td><b>${pc(c.hTP, c.hN)}</b> <span class="note">its detection events matched together</span></td>
        <td>${pc(c.hN - c.hTP, c.hN)} <span class="note">matched as separate errors</span></td>
        <td>${S.hw && S.hw.hook ? '' : 'hook errors are off'}</td></tr></table></div>
      <div class="note" style="margin-top:4px">Logical error rate in shots with at least one missed fault: <b>${rate(c.failMiss, c.shotsMiss)}</b> (${c.shotsMiss.toLocaleString()} shots); with none missed: <b>${rate(c.failClean, c.shotsClean)}</b> (${c.shotsClean.toLocaleString()} shots). A missed fault does not always cause a logical error, since a different correction can be equivalent.</div></div>`;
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
    if (rec.merr && rec.merr.some(me => me.some(v => v))) rows += `<tr><td>Readout errors (hidden)</td>${cols.map(r => `<td style="font-size:12px">${[...rec.merr[r]].map((v, i) => v ? L.X[i].name : null).filter(Boolean).join(' ') || '—'}</td>`).join('')}</tr>`;
    if (rec.check) rows += truthRows(rec, 12, '—');
    rows += `<tr><td style="color:var(--teal)">MWPM fix (Z on)</td>${cols.map(r => `<td style="font-size:12px;color:var(--teal)">${rec.dec[r].cq.map(q => 'D' + (q + 1)).join(' ') || '—'}</td>`).join('')}</tr>`;
    rows += `<tr><td>Logical qubit</td>${cols.map(r => rec.logical[r] ? '<td class="hit">✗ flipped</td>' : '<td style="color:var(--teal)">✓</td>').join('')}</tr>`;
    rows += `<tr><td>Phase Δθ (hidden)</td>${cols.map(r => `<td style="font-size:11.5px;color:var(--text2)">${rec.phases[r] ? [...rec.phases[r]].map((x, q) => Math.abs(x) * 180 / Math.PI >= 0.5 ? `D${q + 1} ${degS(x)}` : null).filter(Boolean).join('<br>') || '—' : '—'}</td>`).join('')}</tr>`;
    $('sl-shotview').innerHTML = `<div class="tw"><table class="simple det"><tr><th>Shot ${selShot + 1}</th>${cols.map(r => `<th>R${r + 1}<br><span class="note">${resTime(r)} ns</span></th>`).join('')}</tr>${rows}</table></div>
      <p class="note">${rec.first ? `First detection: round ${rec.first.r} (${rec.first.a.map(i => L.X[i].name).join(', ')}), ${rec.first.t} ns, ${rec.first.t - hist.tn} ns after onset.` : 'No detection in this shot.'} Highlighted cells are detection events (syndrome changed since the previous round).</p>`;
  }
  function csv() {
    const nq = D * D, head = ['shot', 'round', 'result_time_ns', ...L.X.map(a => a.name + '_syndrome'), ...L.X.map(a => a.name + '_detection'), 'z_errors_hidden', 'gate_z_errors_hidden', 'wrong_readouts_hidden', 'mwpm_correction', 'logical_flipped', ...Array.from({ length: nq }, (_, q) => `dtheta_D${q + 1}_deg`)];
    const lines = [head.join(',')];
    hist.recs.forEach((rec, i) => rec.s.forEach((b, r) => lines.push([i + 1, r + 1, resTime(r), ...[...b].map(sign), ...rec.d[r], `"${[...rec.flips[r]].map((v, q) => v ? 'D' + (q + 1) : null).filter(Boolean).join(' ')}"`, `"${[...rec.gflips[r]].map((v, q) => v ? 'D' + (q + 1) : null).filter(Boolean).join(' ')}"`, `"${[...rec.merr[r]].map((v, i) => v ? L.X[i].name : null).filter(Boolean).join(' ')}"`, `"${rec.dec[r].cq.map(q => 'D' + (q + 1)).join(' ')}"`, rec.logical[r], ...[...rec.phases[r]].map(x => (x * 180 / Math.PI).toFixed(3))].join(','))));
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
      <p class="note">${ou ? 'This shot is one random realization; the theory columns are the average over many shots for the same inputs (press Run in the Lab tab to compare).' : ''} The phase after the sample counts toward the next round, and θ is reset at readout.</p></div>`;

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
  // Tabs: Lab, Results, OU noise, Model. Links with data-goto="<tab>" switch tabs too.
  const TABS = ['lab', 'results', 'noise', 'summary', 'ou', 'model'];
  function showTab(name) {
    TABS.forEach(n => { $('tab-' + n).hidden = n !== name; });
    document.querySelectorAll('.tabs button').forEach(b2 => { const on = b2.dataset.tab === name; b2.classList.toggle('on', on); b2.setAttribute('aria-selected', on); });
    if (name !== 'lab') stop();
    if (name === 'ou') { renderOU(); document.dispatchEvent(new Event('slab:shot')); }
  }
  document.querySelectorAll('.tabs button').forEach(btn => btn.onclick = () => showTab(btn.dataset.tab));
  document.querySelectorAll('[data-goto]').forEach(a => a.onclick = e => { e.preventDefault(); showTab(a.dataset.goto); window.scrollTo(0, 0); });

  // ---------------- the Lab settings as one object (used by the Results tab for sweeps and budgets) ----------------
  const INPUT_KEYS = ['tn', 'dur', 'td', 'f', 'type', 'tc', 'corr', 'ancdrift', 'prop', 'hop', 'keep', 'maxh', 'reset', 'h', 'cnot', 'ro', 'delay', 'T'];
  function getInputs() {
    const o = { d: D, noisy: sel.map((v, q) => v ? q : -1).filter(q => q >= 0) };
    INPUT_KEYS.forEach(k => { const el = $(ids[k]); o[k === 'f' ? 'f_MHz' : k] = el.type === 'checkbox' ? el.checked : (el.tagName === 'SELECT' ? el.value : +el.value); });
    // Hardware error rates go into the job as probabilities (the page shows percent).
    ERR_KEYS.forEach(k => { const x = Number($(ids[k]).value) / 100; o[k] = isFinite(x) ? Math.min(0.5, Math.max(0, x)) : 0; });
    { const t2 = Number($(ids.T2).value); o.T2_us = isFinite(t2) && t2 > 0 ? t2 : 0; }
    o.hook = $(ids.hook).checked;
    return o;
  }
  function setInputs(o) {
    $('sl-d').value = o.d; setDistance(o.d);
    sel = sel.map((_, q) => o.noisy.includes(q)); drawPicker();
    INPUT_KEYS.forEach(k => { const el = $(ids[k]), v = o[k === 'f' ? 'f_MHz' : k]; if (v === undefined) return; if (el.type === 'checkbox') el.checked = !!v; else el.value = v; label(k); });
    $(ids.ancdrift).checked = !!o.ancdrift;           // settings saved before ancilla drift existed: off
    // Settings without hardware errors load as 0.
    ERR_KEYS.forEach(k => { $(ids[k]).value = +((o[k] || 0) * 100).toPrecision(6); });
    $(ids.T2).value = o.T2_us || 0; $(ids.hook).checked = !!o.hook;
    label('maxh'); stop(); newShot();
  }

  // ---------------- qubit picker ----------------
  function drawPicker() {
    const n = sel.filter(Boolean).length;
    $('sl-pickinfo').textContent = `${n} of ${D * D} data qubits selected.`;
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
  // One-line summaries on the folded sections, so the page reads at a glance.
  function updateSummaries() {
    const ou = p.type === 'ou';
    $('ou-only').style.display = ou ? '' : 'none';
    $('sum-burst').textContent = `· from ${p.tn} ns for ${p.dur} ns, ${p.noDecay ? 'no decay' : 'decay ' + p.td + ' ns'}`;
    $('sum-spread').textContent = p.prop ? `· on, ${p.maxh} hop${p.maxh > 1 ? 's' : ''}, ${Math.round(p.keep * 100)}% per hop` : '· off';
    const isW = Math.abs(p.pm - 0.0077) < 1e-9 && Math.abs(p.p2 - 0.0033) < 1e-9 && Math.abs(p.p1 - 0.00035) < 1e-9 && p.T2 === 89 && p.hook;
    const none = !p.st && !p.anyD;
    $('sum-hw').innerHTML = none ? '<b>Perfect hardware:</b> only the drift causes errors.'
      : `<b>${isW ? 'Google Willow' : 'Custom'}:</b> readout ${pct(p.pm)}, CNOT ${pct(p.p2)}, H ${pct(p.p1)}, ${p.T2 > 0 ? 'T<sub>2</sub> ' + p.T2 + ' µs' : 'no idle dephasing'}, hooks ${p.hooks.length ? 'on' : 'off'}.`;
    ['sl-hw-willow', 'sl-hw-ideal'].forEach((id, i) => $(id).classList.toggle('primary', i === 0 ? isW : none));
    $('sum-timing').innerHTML = `<b>Cycle ${p.T} ns</b>${p.T > p.Tset ? ' (stretched to fit)' : ''}: reset ${p.reset}, 4 CNOT layers × ${p.cnot}, readout ${p.ro} ns.`;
    // The same settings in words, for the Model tab.
    const nSel = sel.filter(Boolean).length;
    const drift = nSel ? `${Math.round(p.fMHz * 1000)} kHz ${ou ? `OU drift (τc ${p.tc} ns, ${p.corr === 'common' ? 'correlated' : 'independent'})` : 'steady drift'} on ${nSel === D * D ? 'all' : nSel} of ${D * D} data qubits` : 'no drift';
    $('model-live').innerHTML = `<b>With the current Lab settings:</b> d = ${D}, ${drift}. Per round, a data qubit gets a hardware Z error with up to ${pct(Math.max(...p.qD))}${p.T2 > 0 ? ` (idle part ${pct(p.pI)})` : ''}, an X check reads out wrong with up to ${pct(Math.max(...p.qM))}${p.hooks.length ? `, and each of ${p.hooks.length} hook positions fires with ${pct(p.pHook)}` : ''}. Decoder: ${p.st ? 'space-time MWPM' : 'MWPM per round'}.`;
  }
  function newShot() {
    runId++;
    p = P(); cur = shot(p, true); t = 0; hist = null;
    updateSummaries();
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
  const setHw = vals => { ERR_KEYS.forEach(k => $(ids[k]).value = vals[k]); $(ids.T2).value = vals.T2; $(ids.hook).checked = vals.hook; stop(); newShot(); };
  $('sl-hw-willow').onclick = () => setHw(WILLOW);
  $('sl-hw-ideal').onclick = () => setHw({ pm: 0, p2: 0, p1: 0, T2: 0, hook: false });
  $('sl-group').onchange = () => drawTimeline();
  $('sl-d').onchange =() => { setDistance(+$('sl-d').value); label('maxh'); stop(); newShot(); };

  const presets = {
    single: { sel: 'centre', f: 0.14, dur: 1500, td: 800, type: 'steady', prop: false, tn: 300 },
    allIndep: { sel: 'all', f: 0.06, dur: 6000, td: 20000, type: 'ou', tc: 2000, corr: 'indep', prop: false, tn: 300 },
    allCommon: { sel: 'all', f: 0.06, dur: 6000, td: 20000, type: 'ou', tc: 2000, corr: 'common', prop: false, tn: 300 },
    spread: { sel: 'centre', f: 0.25, dur: 2500, td: 2000, type: 'steady', prop: true, hop: 400, keep: 0.8, maxh: 2, tn: 300 },
    fast: { reset: 40, h: 10, cnot: 30, ro: 100, delay: 50, T: 300 }
  };
  function applyPreset(name) {
    const pr = presets[name]; if (!pr) return;
    Object.entries(pr).forEach(([k, v]) => {
      if (k === 'sel') { sel = sel.map(() => v === 'all'); if (v === 'centre') sel[Math.floor(D / 2) * D + Math.floor(D / 2)] = true; return; }
      const el = $(ids[k]); if (el.type === 'checkbox') el.checked = v; else el.value = v; label(k);
    });
    drawPicker(); stop(); newShot();
  }
  document.querySelectorAll('[data-preset]').forEach(b => b.onclick = () => applyPreset(b.dataset.preset));
  $('sl-scen').onchange = () => { applyPreset($('sl-scen').value); $('sl-scen').value = ''; };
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
  window.SLAB = { P, shot, seededShot, env, decodeRound, decodeST, computeStats, getInputs, setInputs, showTab, NR, stopRun: () => { runId++; }, lattice: () => L, current: () => ({ p, cur, L, D, q: +$('ou-q').value }), setSel: a => { sel = a.slice(); selChanged(); }, getSel: () => sel.slice() };
})();

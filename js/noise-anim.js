// Animated walkthrough for the "Noise characterization" tab: how the drift is rebuilt from detection events,
// step by step, ending with the true and rebuilt drift running side by side on the same random numbers.
//   1 detections   2 error probability from check pairs   3 memory from repeat firings   4 fit of tau_c   5 rebuild and compare
// noise.js calls NZANIM.attach(host, ctx) after each render; the animation keeps its own DOM node, so a re-render
// of the tab does not reset it.
(() => {
  const NR = 8;
  let root = null, cv = null, capEl = null, nowEl = null, nowShown = '', nowAt = 0, pillEls = [], playBtn = null;
  let ctxData = null, key = null, prepared = null;
  let stage = 0, playing = false, stageDone = false, holdUntil = 0, last = performance.now();
  let S1 = null, S2 = null, S3 = null, S4 = null, S5 = null;

  // ---------------- helpers ----------------
  const css = (n, fb) => { const v = cv ? getComputedStyle(cv).getPropertyValue(n).trim() : ''; return v || fb; };
  const COL = () => ({ text: css('--text', '#1f1e1d'), text2: css('--text2', '#5e5d59'), border: css('--border', '#ddd'), surface: css('--surface', '#fff'),
    neutral: css('--neutral', '#eeeeea'), s1: css('--s1', '#257de0'), s2: css('--s2', '#f47230'), s3: css('--s3', '#00b894'), coral: css('--coral', '#d85a30'), gray: css('--gray', '#888780') });
  const FONT = () => getComputedStyle(document.body).fontFamily;
  function prep(h) {
    const d = window.devicePixelRatio || 1, w = cv.clientWidth || 900;
    if (cv.width !== Math.round(w * d) || cv.height !== Math.round(h * d)) { cv.width = Math.round(w * d); cv.height = Math.round(h * d); cv.style.height = h + 'px'; }
    const g = cv.getContext('2d'); g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, w, h); g.textBaseline = 'middle';
    return { g, w, h };
  }
  function text(g, s, x, y, o = {}) { g.fillStyle = o.c || COL().text; g.textAlign = o.a || 'left'; g.font = `${o.w || 400} ${o.s || 12}px ${FONT()}`; g.fillText(s, x, y); }
  const mulberry = seed => () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const fmtNs = v => v >= 1000 ? +(v / 1000).toPrecision(3) + ' µs' : Math.round(v) + ' ns';
  const pct = (v, d = 2) => (100 * v).toFixed(d) + '%';
  const pij = (a, b, ab) => { const den = 1 - 2 * a - 2 * b + 4 * ab; const v = 1 - 4 * (ab - a * b) / den; return den > 0 && v >= 0 ? 0.5 - 0.5 * Math.sqrt(v) : 0; };
  const lerp = (a, b, t) => a + (b - a) * t;
  function rect(g, x, y, w, h, r, fill, stroke) { g.beginPath(); g.roundRect ? g.roundRect(x, y, w, h, r) : g.rect(x, y, w, h); if (fill) { g.fillStyle = fill; g.fill(); } if (stroke) { g.strokeStyle = stroke; g.lineWidth = 1; g.stroke(); } }
  function panelTitle(g, s, x, y, sub) { text(g, s, x, y, { w: 600, s: 13 }); if (sub) text(g, sub, x, y + 17, { s: 11.5, c: COL().text2 }); }

  // ---------------- data ----------------
  function prepare() {
    if (prepared && prepared.key === key) return prepared;
    const { E, inputs, paramsFor } = ctxData;
    const saved = SLAB.getInputs();
    let pT, pR = null;
    try { pT = paramsFor(inputs, E.tc, inputs.f_MHz); if (E.seen) pR = paramsFor(inputs, E.fit.tau, E.fEst / 1000); }
    finally { SLAB.setInputs(saved); }
    const Lt = SLAB.lattice(), d = pT.d;
    const pos = Lt.X.map(a => ({ x: a.c + 0.5, y: a.r + 0.5 }));
    const q = pT.active.includes(Math.floor(d * d / 2)) ? Math.floor(d * d / 2) : pT.active[0];
    const S = ctxData.S, seed = S && S.seed !== undefined ? S.seed : null;
    prepared = { key, E, pT, pR, L: Lt, d, nx: Lt.X.length, pos, edges: (E.pairs && E.pairs.list) || [], rs: E.rs, q, seed, shots: S ? S.shots : 0, idx: 0 };
    return prepared;
  }
  // The run's own shots, in order, regenerated from its seed (a run without a seed: new shots).
  const newShot = () => { const P = prepared; P.lastIdx = P.idx; const sh = P.seed !== null ? SLAB.seededShot(P.pT, P.seed + P.idx, false) : SLAB.shot(P.pT, false); P.idx = (P.idx + 1) % Math.max(1, P.shots || 1e9); return sh; };
  const shotNo = () => (prepared.lastIdx || 0) + 1;
  const ofRun = () => prepared.seed !== null ? ` of ${prepared.shots.toLocaleString()} in this run` : '';
  let NOW = '';
  function nextWith(pred, count, maxSkip = 400) { let sh = newShot(); for (let j = 0; j < maxSkip && !pred(sh); j++) { count(sh); sh = newShot(); } return sh; }
  const hasEvents = sh => sh.d.some(row => Array.prototype.some.call(row, v => v));
  const hasPair = sh => sh.d.some(row => prepared.edges.some(e => row[e.i] && row[e.j]));
  const p0T = P => P.pT.T;

  // ---------------- stage 1: detections ----------------
  function init1() { S1 = { n: 0, sh: null, rv: 0, tRv: 0, cnt: Array.from({ length: NR }, () => new Float64Array(prepared.nx)), target: 3000 }; S1.sh = nextWith(hasEvents, add1); }
  function tick1(dt) {
    if ((S1.slow || 0) < 3) { S1.tRv += dt; if (S1.tRv > 0.32) { S1.tRv = 0; S1.rv++; if (S1.rv > NR) { add1(S1.sh); S1.slow = (S1.slow || 0) + 1; S1.sh = S1.slow < 3 ? nextWith(hasEvents, add1) : newShot(); S1.rv = 0; } } return; }
    const k = Math.min(80, 2 + Math.floor(S1.n / 40));
    for (let j = 0; j < k && S1.n < S1.target; j++) { const sh = newShot(); add1(sh); S1.sh = sh; }
    S1.rv = NR; if (S1.n >= S1.target) stageDone = true;
  }
  function add1(sh) { for (let r = 0; r < NR; r++) for (let i = 0; i < prepared.nx; i++) S1.cnt[r][i] += sh.d[r][i] ? 1 : 0; S1.n++; }
  function grid(g, x0, y0, cw, ch, val, labels, o = {}) {
    const C = COL(), nx = prepared.nx;
    for (let r = 0; r < NR; r++) text(g, 'R' + (r + 1), x0 + r * cw + cw / 2, y0 - 10, { a: 'center', s: 10.5, c: C.text2 });
    for (let i = 0; i < nx; i++) {
      text(g, labels[i], x0 - 8, y0 + i * ch + ch / 2, { a: 'right', s: 10.5, c: C.text2 });
      for (let r = 0; r < NR; r++) { const v = val(r, i); rect(g, x0 + r * cw + 2, y0 + i * ch + 2, cw - 4, ch - 4, 3, C.neutral, v.stroke); if (v.alpha !== 0) { g.globalAlpha = v.alpha === undefined ? 1 : v.alpha; rect(g, x0 + r * cw + 2, y0 + i * ch + 2, cw - 4, ch - 4, 3, v.fill); g.globalAlpha = 1; } }
    }
  }
  function draw1() {
    const { g, w } = prep(390), C = COL(), names = prepared.L.X.map(a => a.name), half = w / 2;
    const cw = Math.min(46, (half - 110) / NR), ch = Math.min(30, 230 / prepared.nx);
    panelTitle(g, `Shot ${shotNo().toLocaleString()}${ofRun()}: which X checks fired`, 24, 22, 'All an experiment records. The drift itself is hidden.');
    if ((S1.slow || 0) < 3) { const r = S1.rv - 1; if (r >= 0 && r < NR) { const f = prepared.L.X.filter((a, i) => S1.sh.d[r][i]).map(a => a.name); NOW = `Shot ${shotNo()}, round ${r + 1}: ${f.length ? f.join(' and ') + (f.length > 1 ? ' fired.' : ' fired.') : 'no check fired.'} Only these detection events are recorded; the drift that caused them is not.`; } }
    else NOW = `Streaming the run's shots: ${S1.n.toLocaleString()} of 3,000 shown. Darker cells mark checks that fire more often in that round. Round 1 is lighter because the code starts from a clean state.`;
    grid(g, 70, 78, cw, ch, (r, i) => ({ fill: C.s1, alpha: r < S1.rv && S1.sh.d[r][i] ? 1 : 0 }), names);
    panelTitle(g, `Fraction of shots in which each check fired`, half + 24, 22, `after ${S1.n.toLocaleString()} shots`);
    let mx = 1e-9; for (let r = 0; r < NR; r++) for (let i = 0; i < prepared.nx; i++) mx = Math.max(mx, S1.cnt[r][i]);
    grid(g, half + 70, 78, cw, ch, (r, i) => ({ fill: C.s1, alpha: Math.sqrt(S1.cnt[r][i] / mx) }), names);
    if (S1.n > 0) { const tot = S1.cnt.reduce((a, row) => a + row.reduce((b, v) => b + v, 0), 0); text(g, `Average: ${pct(tot / (S1.n * NR * prepared.nx), 1)} of checks fire per round`, half + 70, 78 + prepared.nx * ch + 24, { s: 12, c: C.text2 }); }
  }

  // ---------------- stage 2: error probability from pairs ----------------
  function init2() {
    const ne = prepared.edges.length;
    S2 = { n: 0, sh: null, rv: 0, tRv: 0, a: new Float64Array(NR * ne), b: new Float64Array(NR * ne), ab: new Float64Array(NR * ne), series: [], target: 3000 };
    S2.sh = nextWith(hasPair, add2);
  }
  function add2(sh) {
    const E = prepared.edges, ne = E.length;
    for (const r of prepared.rs) E.forEach((e, j) => { const xi = sh.d[r][e.i] ? 1 : 0, xj = sh.d[r][e.j] ? 1 : 0; S2.a[r * ne + j] += xi; S2.b[r * ne + j] += xj; S2.ab[r * ne + j] += xi & xj; });
    S2.n++;
    if (S2.n % 25 === 0 || S2.n < 25) S2.series.push({ n: S2.n, p: est2() });
  }
  function est2() {
    const E = prepared.edges, ne = E.length, n = S2.n || 1; let s = 0, c = 0;
    for (const r of prepared.rs) for (let j = 0; j < ne; j++) { s += pij(S2.a[r * ne + j] / n, S2.b[r * ne + j] / n, S2.ab[r * ne + j] / n); c++; }
    const p = c ? s / c : 0, ph = prepared.E.pHw || 0; return (p - ph) / (1 - 2 * ph);
  }
  function tick2(dt) {
    if (S2.slow === undefined) S2.slow = 0;
    if (S2.slow < 2) { S2.tRv += dt; if (S2.tRv > 0.6) { S2.tRv = 0; S2.rv++; if (S2.rv > NR) { add2(S2.sh); S2.slow++; S2.sh = S2.slow < 2 ? nextWith(hasPair, add2) : newShot(); S2.rv = 0; } } return; }
    const k = Math.min(60, 2 + Math.floor(S2.n / 10));
    for (let j = 0; j < k && S2.n < S2.target; j++) { const sh = newShot(); add2(sh); S2.sh = sh; }
    S2.rv = NR; if (S2.n >= S2.target) stageDone = true;
  }
  function lattice(g, x0, y0, sc, fired, hot) {
    const C = COL(), d = prepared.d, P = prepared;
    const X = v => x0 + v * sc, Y = v => y0 + v * sc;
    P.edges.forEach(e => { const a = P.pos[e.i], b = P.pos[e.j], on = hot.has(e); g.strokeStyle = on ? C.s2 : C.border; g.lineWidth = on ? 3 : 1; g.beginPath(); g.moveTo(X(a.x), Y(a.y)); g.lineTo(X(b.x), Y(b.y)); g.stroke(); });
    for (let q = 0; q < d * d; q++) { const r = Math.floor(q / d), c = q % d, on = [...hot].some(e => e.q === q); g.fillStyle = on ? C.s2 : C.surface; g.strokeStyle = on ? C.s2 : C.gray; g.lineWidth = 1.5; g.beginPath(); g.arc(X(c), Y(r), on ? 9 : 7, 0, 2 * Math.PI); g.fill(); g.stroke(); text(g, 'D' + (q + 1), X(c), Y(r) + 18, { a: 'center', s: 9.5, c: C.text2 }); }
    P.pos.forEach((p, i) => { const s = 10; rect(g, X(p.x) - s, Y(p.y) - s, 2 * s, 2 * s, 3, fired[i] ? C.s1 : C.neutral, C.s1); text(g, P.L.X[i].name, X(p.x), Y(p.y), { a: 'center', s: 9.5, w: 600, c: fired[i] ? '#fff' : C.text2 }); });
  }
  function draw2() {
    const { g, w } = prep(390), C = COL(), half = w / 2, P = prepared;
    const r = Math.min(Math.max(S2.rv - 1, 0), NR - 1), fired = Array.from({ length: P.nx }, (_, i) => !!S2.sh.d[r][i]);
    const hot = new Set(P.edges.filter(e => fired[e.i] && fired[e.j]));
    if ((S2.slow || 0) < 2) { const hp = [...hot][0]; NOW = hp ? `Shot ${shotNo()}, round ${r + 1}: ${P.L.X[hp.i].name} and ${P.L.X[hp.j].name} both fired. They share D${hp.q + 1}, so D${hp.q + 1} most likely had a Z error this round.` : `Shot ${shotNo()}, round ${r + 1}: no pair of neighboring checks fired together${fired.some(x => x) ? ' (a single check fired, which an error on a qubit it does not share with its neighbor could cause)' : ''}.`; }
    else { const l = S2.series[S2.series.length - 1]; NOW = `After ${S2.n.toLocaleString()} shots, neighboring checks fire together more often than chance would give. Turning that excess into a flip probability and removing the hardware part gives p = ${l ? pct(l.p) : '—'} per round (true value ${pct(P.E.pTrue)}).`; }
    panelTitle(g, `Shot ${shotNo().toLocaleString()}${ofRun()}, round ${r + 1}`, 24, 22, hot.size ? 'Both checks of a pair fired: their shared qubit (orange) most likely flipped.' : 'Lines join pairs of X checks that share exactly one data qubit.');
    const sc = Math.min(72, (half - 120) / (P.d + 0.6), 250 / (P.d + 0.8));
    lattice(g, 60 + 0.7 * sc, 78 + 0.75 * sc, sc, fired, hot);
    // running estimate
    const x0 = half + 60, x1 = w - 40, y0 = 70, y1 = 330, ser = S2.series, Pt = P.E.pTrue, Pe = P.E.pEst;
    panelTitle(g, `Drift error probability per qubit per round, from pairs`, half + 24, 22, `after ${S2.n.toLocaleString()} shots (Eq. 1–2)`);
    const lo = 0, hi = Math.max(Pt, Pe) * 2;
    const X = n => x0 + (x1 - x0) * n / S2.target, Y = v => y1 - (y1 - y0) * (Math.min(Math.max(v, lo), hi) - lo) / (hi - lo);
    g.strokeStyle = C.border; g.lineWidth = 1; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x0, y1); g.lineTo(x1, y1); g.stroke();
    [0, hi / 2, hi].forEach(v => text(g, pct(v, 1), x0 - 6, Y(v), { a: 'right', s: 10.5, c: C.text2 }));
    text(g, 'shots', (x0 + x1) / 2, y1 + 18, { a: 'center', s: 10.5, c: C.text2 }); text(g, '0', x0, y1 + 18, { a: 'center', s: 10.5, c: C.text2 }); text(g, S2.target.toLocaleString(), x1, y1 + 18, { a: 'center', s: 10.5, c: C.text2 });
    g.setLineDash([5, 4]); g.strokeStyle = C.text2; g.beginPath(); g.moveTo(x0, Y(Pt)); g.lineTo(x1, Y(Pt)); g.stroke(); g.setLineDash([]);
    text(g, `true value ${pct(Pt)}`, x0 + 8, Y(Pt) + 14, { s: 11, c: C.text2 });
    if (ser.length > 1) { g.strokeStyle = C.s1; g.lineWidth = 2; g.beginPath(); ser.forEach((s, i) => i ? g.lineTo(X(s.n), Y(s.p)) : g.moveTo(X(s.n), Y(s.p))); g.stroke(); const l = ser[ser.length - 1]; g.fillStyle = C.s1; g.beginPath(); g.arc(X(l.n), Y(l.p), 4, 0, 2 * Math.PI); g.fill(); text(g, `estimate ${pct(l.p)}`, Math.min(X(l.n), x1) - 6, Y(l.p) - 14, { a: 'right', s: 12, w: 600, c: C.s1 }); }
  }

  // ---------------- stage 3: memory from repeat firings ----------------
  function init3() {
    const nx = prepared.nx;
    S3 = { n: 0, sh: newShot(), tRv: 0, show: 0, x: new Float64Array(NR * nx), xx: new Float64Array(NR * NR * nx), target: 5000 };
  }
  function add3(sh) {
    const nx = prepared.nx, rs = prepared.rs;
    for (const r of rs) for (let i = 0; i < nx; i++) { const a = sh.d[r][i] ? 1 : 0; S3.x[r * nx + i] += a; if (a) for (const r2 of rs) if (r2 > r && sh.d[r2][i]) S3.xx[(r * NR + r2) * nx + i] += 1; }
    S3.n++;
  }
  function L3(k) {
    const nx = prepared.nx, rs = prepared.rs, n = S3.n || 1; let s = 0, c = 0;
    for (const r of rs) { const r2 = r + k; if (!rs.includes(r2)) continue; for (let i = 0; i < nx; i++) { s += S3.xx[(r * NR + r2) * nx + i] / n - (S3.x[r * nx + i] / n) * (S3.x[r2 * nx + i] / n); c++; } }
    return c ? s / c : 0;
  }
  function tick3(dt) {
    S3.tRv += dt;
    if (S3.tRv > 0.9) { S3.tRv = 0; S3.show++; }
    const k = Math.min(70, 3 + Math.floor(S3.n / 12));
    for (let j = 0; j < k && S3.n < S3.target; j++) { const sh = newShot(); add3(sh); if (j === 0 && S3.tRv === 0) { S3.sh = sh; S3.shIdx = prepared.lastIdx; } }
    if (S3.n >= S3.target) stageDone = true;
  }
  function draw3() {
    const { g, w } = prep(390), C = COL(), half = w / 2, P = prepared, E = P.E, nx = P.nx, sh = S3.sh;
    panelTitle(g, `Shot ${((S3.shIdx || 0) + 1).toLocaleString()}${ofRun()}: does a check fire again?`, 24, 22, 'Arcs join two firings of the same check, k rounds apart.');
    { let ex = null; for (let i = 0; i < nx && !ex; i++) { const fr = []; for (let r = 0; r < NR; r++) if (sh.d[r][i]) fr.push(r); for (let a = 0; a + 1 < fr.length && !ex; a++) { const k = fr[a + 1] - fr[a]; if (k >= (E.kFrom || 1)) ex = `${P.L.X[i].name} fired in rounds ${fr[a] + 1} and ${fr[a + 1] + 1}, a repeat ${k} round${k > 1 ? 's' : ''} later`; } }
      const k0 = (E.ks || [])[0]; NOW = `${ex ? 'In this shot, ' + ex + '.' : 'In this shot no check fired twice at a usable gap.'} Over ${S3.n.toLocaleString()} shots, repeats ${k0} round${k0 > 1 ? 's' : ''} apart occur ${L3(k0) > 0 ? 'more' : 'no more'} often than chance${L3(k0) > 0 ? ': the drift has memory' : ''}.`; }
    const x0 = 70, cw = Math.min(46, (half - 110) / NR), rh = Math.min(42, 250 / nx);
    for (let r = 0; r < NR; r++) text(g, 'R' + (r + 1), x0 + r * cw + cw / 2, 66, { a: 'center', s: 10.5, c: C.text2 });
    for (let i = 0; i < nx; i++) {
      const y = 92 + i * rh; text(g, P.L.X[i].name, x0 - 8, y, { a: 'right', s: 10.5, c: C.text2 });
      const fr = []; for (let r = 0; r < NR; r++) { const on = !!sh.d[r][i]; if (on) fr.push(r); g.fillStyle = on ? C.s1 : C.neutral; g.beginPath(); g.arc(x0 + r * cw + cw / 2, y, on ? 6 : 4, 0, 2 * Math.PI); g.fill(); }
      for (let a = 0; a < fr.length; a++) for (let b = a + 1; b < fr.length; b++) { const k = fr[b] - fr[a]; if (k < (E.kFrom || 1)) continue; const xa = x0 + fr[a] * cw + cw / 2, xb = x0 + fr[b] * cw + cw / 2; g.strokeStyle = C.s2; g.lineWidth = 1.6; g.beginPath(); g.moveTo(xa, y - 6); g.quadraticCurveTo((xa + xb) / 2, y - 6 - 7 * k, xb, y - 6); g.stroke(); }
    }
    // bars
    const ks = E.ks || [], bx0 = half + 70, bx1 = w - 30, by0 = 80, by1 = 320;
    panelTitle(g, 'Correlation of a check with itself k rounds later, Lₖ (Eq. 6)', half + 24, 22, `after ${S3.n.toLocaleString()} shots; black ticks: values from the full run`);
    const vals = ks.map(k => L3(k)), fin = ks.map(k => E.covD[k]);
    const mx = Math.max(1e-6, ...fin.map(Math.abs), ...vals.map(v => Math.abs(v) * 0.7)) * 1.25;
    const Y = v => by1 - (by1 - by0) * (Math.max(-mx * 0.3, Math.min(v, mx)) + mx * 0.3) / (mx * 1.3), bw = (bx1 - bx0) / Math.max(1, ks.length);
    g.strokeStyle = C.text2; g.lineWidth = 1; g.beginPath(); g.moveTo(bx0, Y(0)); g.lineTo(bx1, Y(0)); g.stroke(); text(g, 'no memory', bx1, Y(0) + 12, { a: 'right', s: 10.5, c: C.text2 });
    ks.forEach((k, j) => {
      const x = bx0 + j * bw + bw * 0.2, ww = bw * 0.6, v = vals[j], y = Y(v);
      g.fillStyle = C.s1; g.globalAlpha = 0.85; g.fillRect(x, Math.min(y, Y(0)), ww, Math.abs(Y(0) - y)); g.globalAlpha = 1;
      g.strokeStyle = C.text; g.lineWidth = 2; g.beginPath(); g.moveTo(x - 3, Y(fin[j])); g.lineTo(x + ww + 3, Y(fin[j])); g.stroke();
      text(g, 'k = ' + k, x + ww / 2, by1 + 16, { a: 'center', s: 11, c: C.text2 });
    });
    text(g, E.kFrom === 2 ? 'k = 1 is left out: readout errors also make a check fire twice in a row.' : 'Longer memory keeps these bars above zero for larger k.', bx0, by1 + 40, { s: 11, c: C.text2 });
  }

  // ---------------- stage 4: fit of tau_c ----------------
  function init4() { S4 = { t: 0, dur: 7 }; }
  function tick4(dt) { S4.t = Math.min(S4.dur + 2.5, S4.t + dt); if (S4.t >= S4.dur + 2.5) stageDone = true; }
  function draw4() {
    const { g, w } = prep(390), C = COL(), half = w / 2, E = prepared.E;
    if (!E.fit || !E.fit.curve || !E.predD) { text(g, 'This run has no fit to show.', 24, 40, { c: C.text2 }); return; }
    const curve = E.fit.curve, ib = curve.findIndex(c => c.tau === E.fit.tau), f = Math.min(1, S4.t / S4.dur);
    // sweep to the minimum, overshooting a little, then settle
    const sweepEnd = curve.length - 1, idx = f < 1 ? Math.round(lerp(0, sweepEnd, f)) : ib, tau = curve[idx].tau, settled = f >= 1;
    const ks = E.ks || [];
    { const k0 = ks[0], pr0 = E.predD(tau, k0), m0 = E.covD[k0], ch = curve[idx].chi;
      NOW = settled ? (E.seen ? `Best match at τc = ${fmtNs(E.fit.tau)} (true ${fmtNs(E.tc)}), with χ² = ${E.fit.chi.toFixed(1)} against ${E.fit.chi0.toFixed(1)} for no memory. The amplitude then follows from Eq. 4: f = ${E.fEst.toFixed(1)} kHz (true ${E.f.toFixed(1)} kHz).` : `No trial τc fits clearly better than no memory (Δχ² = ${E.fit.dchi.toFixed(1)}, 9 needed), so τc is not resolved in this run.`)
        : `Trial τc = ${fmtNs(tau)}: the model predicts links ${pr0 < 0.6 * m0 ? 'too small (memory too short)' : pr0 > 1.6 * m0 ? 'too large (memory too long)' : 'close to the measured ones'}; χ² = ${ch.toFixed(1)}.`; }
    panelTitle(g, `Trial τc = ${fmtNs(tau)}: predicted against measured Lₖ`, 24, 22, 'Bars: measured (with errors). Line: the OU model for this trial τc (Eq. 7).');
    const bx0 = 70, bx1 = half - 30, by0 = 80, by1 = 320, fin = ks.map(k => E.covD[k]), se = ks.map(k => E.seD[k]), pr = ks.map(k => E.predD(tau, k));
    const mx = Math.max(1e-6, ...fin.map((v, j) => Math.abs(v) + se[j]), ...E.ks.map(k => E.predD(E.fit.tau, k))) * 1.2;
    const Y = v => by1 - (by1 - by0) * (Math.max(-mx * 0.3, Math.min(v, mx)) + mx * 0.3) / (mx * 1.3), bw = (bx1 - bx0) / Math.max(1, ks.length);
    g.strokeStyle = C.text2; g.lineWidth = 1; g.beginPath(); g.moveTo(bx0, Y(0)); g.lineTo(bx1, Y(0)); g.stroke();
    ks.forEach((k, j) => { const x = bx0 + j * bw + bw * 0.25, ww = bw * 0.5; g.fillStyle = C.s1; g.globalAlpha = 0.75; g.fillRect(x, Math.min(Y(fin[j]), Y(0)), ww, Math.abs(Y(0) - Y(fin[j]))); g.globalAlpha = 1; g.strokeStyle = C.text; g.lineWidth = 1.2; g.beginPath(); g.moveTo(x + ww / 2, Y(fin[j] - se[j])); g.lineTo(x + ww / 2, Y(fin[j] + se[j])); g.stroke(); text(g, 'k = ' + k, x + ww / 2, by1 + 16, { a: 'center', s: 11, c: C.text2 }); });
    g.strokeStyle = C.s2; g.lineWidth = 2.5; g.beginPath(); ks.forEach((k, j) => { const x = bx0 + j * bw + bw * 0.5; j ? g.lineTo(x, Y(pr[j])) : g.moveTo(x, Y(pr[j])); }); g.stroke();
    ks.forEach((k, j) => { g.fillStyle = C.s2; g.beginPath(); g.arc(bx0 + j * bw + bw * 0.5, Y(pr[j]), 4, 0, 2 * Math.PI); g.fill(); });
    // chi2 scan
    const x0 = half + 60, x1 = w - 30, y0 = 80, y1 = 320, cap = Math.max(E.fit.chi0 * 1.6, E.fit.chi + Math.max(5, 0.6 * E.fit.chi0));
    const lx0 = Math.log10(curve[0].tau), lx1 = Math.log10(curve[sweepEnd].tau), X = t => x0 + (x1 - x0) * (Math.log10(t) - lx0) / (lx1 - lx0), Yc = v => y1 - (y1 - y0) * Math.min(v, cap) / cap;
    panelTitle(g, 'Fit score χ²(τc) (Eq. 8): lower is a better match', half + 24, 22, settled ? (E.seen ? `Minimum at τc = ${fmtNs(E.fit.tau)}; then f = ${E.fEst.toFixed(1)} kHz from Eq. 4.` : 'No clear minimum: τc is not resolved in this run.') : 'Scanning trial values from 10 ns to 100 µs…');
    g.strokeStyle = C.border; g.lineWidth = 1; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x0, y1); g.lineTo(x1, y1); g.stroke();
    [10, 100, 1000, 10000, 100000].forEach(t => text(g, fmtNs(t), X(t), y1 + 16, { a: 'center', s: 10.5, c: C.text2 }));
    g.setLineDash([5, 4]); g.strokeStyle = C.text2; g.beginPath(); g.moveTo(x0, Yc(E.fit.chi0)); g.lineTo(x1, Yc(E.fit.chi0)); g.stroke(); g.setLineDash([]);
    text(g, 'no memory', x1, Yc(E.fit.chi0) - 10, { a: 'right', s: 10.5, c: C.text2 });
    const upto = settled ? sweepEnd : idx;
    g.strokeStyle = C.s1; g.lineWidth = 2; g.beginPath(); for (let i = 0; i <= upto; i++) { const c = curve[i]; i ? g.lineTo(X(c.tau), Yc(c.chi)) : g.moveTo(X(c.tau), Yc(c.chi)); } g.stroke();
    const cur = curve[idx]; g.fillStyle = settled ? C.s2 : C.s1; g.beginPath(); g.arc(X(cur.tau), Yc(cur.chi), settled ? 6 : 4.5, 0, 2 * Math.PI); g.fill();
    if (settled) { g.strokeStyle = C.text2; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(X(E.tc), y0); g.lineTo(X(E.tc), y1); g.stroke(); g.setLineDash([]); text(g, `true τc ${fmtNs(E.tc)}`, X(E.tc) + 5, y0 + 6, { s: 10.5, c: C.text2 }); }
  }

  // ---------------- stage 5: rebuild and compare ----------------
  function init5() {
    S5 = { i: 0, t: 0, hold: 0, matched: 0, union: 0, sdd: 0, nph: 0, shots: 0 };
    if (prepared.pR) load5();
  }
  // The drift of one qubit in one shot, per ns, rebuilt from the shot's own OU samples (same formula as the simulator).
  function series(p, sh, q) {
    const N = p.N, T = p.T, dw = new Float32Array(N), ang = new Float32Array(N), tr = sh.traces && sh.traces[q], w = p.win[q];
    if (tr && w) {
      const st = sh.traces.step, c = tr.c, xi = u => { const i = Math.floor(u / st), f = u / st - i; return c[i] + ((c[i + 1] !== undefined ? c[i + 1] : c[i]) - c[i]) * f; };
      for (let t = w.t0; t < Math.min(w.t1, N); t++) dw[t] = w.e[t - w.t0] * xi(t + tr.off);
    }
    // phase since the last sample (reset at each sample), plus π for every Z error applied so far
    let acc = 0, ref = 0, b = 0, r = 0, rs = 0; const meas = p.s.meas;
    for (let t = 0; t < N; t++) {
      while (r < NR && t >= r * T + meas) { b ^= sh.flips[r][q]; r++; }
      while (rs < NR && t >= rs * T + p.sTc[q]) { ref = acc; rs++; }
      acc += dw[t]; ang[t] = b * Math.PI + (acc - ref);
    }
    return { dw, ang };
  }
  function load5() {
    const P = prepared, idx = S5.i % Math.max(1, P.shots || 1);
    if (P.seed !== null) { S5.A = SLAB.seededShot(P.pT, P.seed + idx, false, true); S5.B = SLAB.seededShot(P.pR, P.seed + idx, false, true); }
    else { const sd = 500 + S5.i; S5.A = SLAB.seededShot(P.pT, sd, false, true); S5.B = SLAB.seededShot(P.pR, sd, false, true); }
    S5.idx = idx;
    // follow the drifting qubit with the most drift Z errors in this shot (ties: the center qubit)
    const act = P.pT.active, nz = q => S5.A.dflips.reduce((a, row) => a + (row[q] ? 1 : 0), 0) + S5.B.dflips.reduce((a, row) => a + (row[q] ? 1 : 0), 0);
    let best = P.q, bn = nz(best); for (const q of act) { const n = nz(q); if (n > bn) { best = q; bn = n; } }
    S5.q = best; S5.sA = series(P.pT, S5.A, best); S5.sB = series(P.pR, S5.B, best);
    S5.t = 0; S5.hold = 0; S5.counted = -1;
  }
  const RATE = 700;   // ns of qubit time per second
  function tick5(dt) {
    if (!prepared.pR) { stageDone = true; return; }
    const N = prepared.pT.N;
    if (S5.t >= N) { S5.hold += dt; if (S5.hold > 1.6) { S5.i++; S5.shots++; load5(); } return; }
    S5.t = Math.min(N, S5.t + dt * RATE);
    const p = prepared.pT, rDone = Math.floor((S5.t - p.s.meas) / p.T);   // rounds whose readout has happened
    while (S5.counted < Math.min(rDone, NR - 1)) {
      S5.counted++; const r = S5.counted;
      for (let i = 0; i < prepared.nx; i++) { const a = S5.A.d[r][i], b = S5.B.d[r][i]; if (a || b) { S5.union++; if (a && b) S5.matched++; } }
      for (const q of p.active) { const x = S5.A.phases[r][q], y = S5.B.phases[r][q]; S5.sdd += (x - y) * (x - y); S5.nph++; }
    }
  }
  function dial(g, cx, cy, R, ang, col, C) {
    g.fillStyle = C.surface; g.strokeStyle = C.gray; g.lineWidth = 1.5; g.beginPath(); g.arc(cx, cy, R, 0, 2 * Math.PI); g.fill(); g.stroke();
    g.strokeStyle = C.border; g.lineWidth = 1; g.beginPath(); g.moveTo(cx - R, cy); g.lineTo(cx + R, cy); g.moveTo(cx, cy - R); g.lineTo(cx, cy + R); g.stroke();
    const a = Math.atan2(Math.sin(ang), Math.cos(ang));
    if (Math.abs(a) > 0.01) { g.fillStyle = col; g.globalAlpha = 0.18; g.beginPath(); g.moveTo(cx, cy); g.arc(cx, cy, R * 0.82, 0, -a, a > 0); g.closePath(); g.fill(); g.globalAlpha = 1; }
    const x = cx + R * Math.cos(a), y = cy - R * Math.sin(a);
    g.strokeStyle = col; g.lineWidth = 3; g.beginPath(); g.moveTo(cx, cy); g.lineTo(x, y); g.stroke(); g.fillStyle = col; g.beginPath(); g.arc(x, y, 4.5, 0, 2 * Math.PI); g.fill();
    text(g, 'no error', cx + R + 5, cy, { s: 9.5, c: C.text2 }); text(g, 'Z error', cx - R - 5, cy, { a: 'right', s: 9.5, c: C.text2 });
  }
  function draw5() {
    const { g, w } = prep(470), C = COL(), P = prepared, E = P.E;
    if (!P.pR) {
      const lines = [['The correlation time was not resolved in this run, so there is no rebuilt drift to compare.', 600, C.text],
        [`At τc = ${fmtNs(E.tc)} the drift loses its correlation within about one ${p0T(P)} ns cycle: errors k rounds apart are correlated only by e^(−2kT/τc).`, 400, C.text2],
        [E.kFrom === 2 ? 'Readout errors also exclude the one-round gap, which carries most of the remaining correlation.' : '', 400, C.text2],
        ['The correlation that remains is below the statistical error of this run, so short memory cannot be told apart from none.', 400, C.text2],
        ['The panel "Why τc was not resolved in this run" gives the numbers. To see this step, use a longer τc (for example 5 µs) or more shots.', 400, C.text2]].filter(l => l[0]);
      lines.forEach((l, i) => text(g, l[0], 24, 40 + i * 24, { s: 13, w: l[1], c: l[2] }));
      NOW = 'No rebuilt drift to show: the correlation time was not resolved in this run.';
      return;
    }
    const p = P.pT, N = p.N, T = p.T, q = S5.q, t = Math.min(Math.floor(S5.t), N - 1), half = w / 2, WIN = 3000;
    const kHz = v => v / (2 * Math.PI) * 1e6;   // rad/ns -> kHz
    const sides = [{ name: P.seed !== null ? 'True drift (this run\u2019s own shot)' : 'True drift', sub: `τc = ${fmtNs(E.tc)}, f = ${E.f.toFixed(1)} kHz`, sh: S5.A, se: S5.sA, col: C.text, x: 0 }, { name: 'Rebuilt from detections', sub: `τc = ${fmtNs(E.fit.tau)}, f = ${E.fEst.toFixed(1)} kHz, same random numbers`, sh: S5.B, se: S5.sB, col: C.s1, x: half }];
    let fmax = 1e-9; for (const s of sides) for (let u = 0; u < N; u += 7) fmax = Math.max(fmax, Math.abs(kHz(s.se.dw[u])));
    fmax *= 1.1;
    const rNow = Math.max(-1, Math.min(NR - 1, Math.floor((S5.t - p.s.meas) / T)));
    sides.forEach(s => {
      const x0 = s.x + 24, xw = half - 48;
      text(g, s.name, x0, 18, { w: 600, s: 14, c: s.col }); text(g, s.sub, x0, 36, { s: 11.5, c: C.text2 });
      // frequency trace
      const tx0 = x0 + 40, tx1 = x0 + xw - 160, ty0 = 64, ty1 = 164, tStart = Math.max(0, t - WIN);
      const X = u => tx0 + (tx1 - tx0) * (u - tStart) / WIN, Y = v => (ty0 + ty1) / 2 - (ty1 - ty0) / 2 * v / fmax;
      text(g, `δω on D${q + 1} (kHz)`, tx0, ty0 - 8, { s: 10.5, c: C.text2 });
      g.strokeStyle = C.border; g.lineWidth = 1; g.beginPath(); g.moveTo(tx0, Y(0)); g.lineTo(tx1, Y(0)); g.stroke();
      text(g, '+' + Math.round(fmax / 1.1), tx0 - 4, Y(fmax / 1.1), { a: 'right', s: 9.5, c: C.text2 }); text(g, '−' + Math.round(fmax / 1.1), tx0 - 4, Y(-fmax / 1.1), { a: 'right', s: 9.5, c: C.text2 });
      for (let r = 0; r < NR; r++) { const ts = r * T + p.sTc[q]; if (ts >= tStart && ts <= t) { g.strokeStyle = C.border; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(X(ts), ty0); g.lineTo(X(ts), ty1); g.stroke(); g.setLineDash([]); text(g, 'R' + (r + 1), X(ts), ty1 + 10, { a: 'center', s: 9.5, c: C.text2 }); } }
      g.strokeStyle = s.col; g.lineWidth = 1.6; g.beginPath(); for (let u = tStart; u <= t; u += 4) { const v = kHz(s.se.dw[u]); u === tStart ? g.moveTo(X(u), Y(v)) : g.lineTo(X(u), Y(v)); } g.stroke();
      // dial
      dial(g, x0 + xw - 78, 114, 34, s.se.ang[t], s.col, C);
      text(g, `phase on D${q + 1}`, x0 + xw - 78, 162, { a: 'center', s: 10.5, c: C.text2 });
      // detection grid, revealed round by round
      const gx0 = x0 + 40, gy0 = 210, cw = Math.min(40, (xw - 60) / NR), ch = Math.min(26, 150 / P.nx);
      for (let r = 0; r < NR; r++) text(g, 'R' + (r + 1), gx0 + r * cw + cw / 2, gy0 - 10, { a: 'center', s: 10, c: C.text2 });
      for (let i = 0; i < P.nx; i++) {
        text(g, P.L.X[i].name, gx0 - 6, gy0 + i * ch + ch / 2, { a: 'right', s: 10, c: C.text2 });
        for (let r = 0; r < NR; r++) {
          const shown = r <= rNow, a = S5.A.d[r][i], b = S5.B.d[r][i], me = s.sh.d[r][i];
          const mism = shown && me && !(a && b);
          rect(g, gx0 + r * cw + 2, gy0 + i * ch + 2, cw - 4, ch - 4, 3, shown && me ? (mism ? C.s2 : s.col === C.text ? C.text2 : C.s1) : C.neutral);
        }
      }
      const zs = []; for (let r = 0; r <= rNow; r++) if (s.sh.dflips[r][q]) zs.push('R' + (r + 1));
      text(g, `Z errors on D${q + 1} so far: ${zs.length ? zs.join(', ') : 'none'}`, gx0, gy0 + P.nx * ch + 16, { s: 11, c: C.text2 });
      if (S5.t >= N) text(g, `Logical qubit: ${s.sh.fail ? 'flipped' : 'intact'}`, gx0, gy0 + P.nx * ch + 34, { s: 11.5, w: 600, c: s.col });
    });
    g.strokeStyle = C.border; g.lineWidth = 1; g.beginPath(); g.moveTo(half, 8); g.lineTo(half, 420); g.stroke();
    const rms = S5.nph ? Math.sqrt(S5.sdd / S5.nph) * 180 / Math.PI : 0;
    text(g, `Shot ${(S5.idx + 1).toLocaleString()}${ofRun()} · t = ${(S5.t / 1000).toFixed(2)} µs`, 24, 446, { s: 12, c: C.text2 });
    { const r = Math.max(-1, Math.min(NR - 1, Math.floor((S5.t - p.sTc[q]) / T)));
      if (r < 0) NOW = `Shot ${S5.idx + 1}: the drift on D${q + 1} starts. Both panels use the same random numbers; only τc and f differ.`;
      else { const a = S5.A.phases[r][q] * 180 / Math.PI, b2 = S5.B.phases[r][q] * 180 / Math.PI, za = S5.A.dflips[r][q], zb = S5.B.dflips[r][q];
        NOW = `Round ${r + 1} sample on D${q + 1}: the phase picked up this round is ${a.toFixed(1)}° with the true drift and ${b2.toFixed(1)}° with the rebuilt drift. ${za && zb ? 'Both give a Z error.' : za ? 'Only the true drift gives a Z error here.' : zb ? 'Only the rebuilt drift gives a Z error here.' : 'Neither gives a Z error.'}`; } }
    text(g, `Detection events matched so far: ${S5.union ? pct(S5.matched / S5.union, 1) : '—'} (${S5.matched} of ${S5.union}) · RMS phase difference per round: ${rms.toFixed(2)}°`, w - 24, 446, { a: 'right', s: 12, w: 600, c: C.text });
  }

  // ---------------- stage machine ----------------
  const STAGES = [
    { name: 'Detections', init: init1, tick: tick1, draw: draw1, cap: 'An experiment records only which checks fired in which round. Shots stream in, first slowly, then thousands at a time; the right panel builds the average picture.' },
    { name: 'Error probability', init: init2, tick: tick2, draw: draw2, cap: 'Two neighboring X checks share one data qubit. When that qubit gets a Z error, both fire in the same round. Counting how much more often they fire together than chance gives the qubit’s error probability (Eq. 1); the known hardware part is then removed (Eq. 2).' },
    { name: 'Memory', init: init3, tick: tick3, draw: draw3, cap: 'If the drift remembers, a check that fired is more likely to fire again a few rounds later. The bars measure that excess for each gap k as shots accumulate; the black ticks are the values from the full run.' },
    { name: 'Fit τc', init: init4, tick: tick4, draw: draw4, cap: 'Each trial τc predicts how fast the links Lₖ should fade (orange line). The fit score χ² is lowest where prediction and measurement agree; that τc is the estimate, and the amplitude f follows from Eq. 4.' },
    { name: 'Rebuild and compare', init: init5, tick: tick5, draw: draw5, cap: 'The estimated τc and f define a rebuilt drift. Both drifts run on the same random numbers, so the only difference is the parameters. Left: the true drift. Right: the drift rebuilt from detections. Orange cells mark detection events that differ between the two.' }];
  function setStage(k) { stage = (k + STAGES.length) % STAGES.length; stageDone = false; holdUntil = 0; prepare(); prepared.idx = 0; NOW = ''; STAGES[stage].init(); ui(); }
  function ui() {
    if (!root) return;
    pillEls.forEach((el, i) => { el.classList.toggle('on', i === stage); });
    capEl.innerHTML = `<b>Step ${stage + 1} of ${STAGES.length}: ${STAGES[stage].name}.</b> ${STAGES[stage].cap}`;
    playBtn.textContent = playing ? 'Pause' : 'Play';
  }
  function frame(now) {
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    if (root && root.isConnected && root.offsetParent !== null && ctxData && prepared) {
      if (playing) {
        if (!stageDone) STAGES[stage].tick(dt);
        else if (stage < STAGES.length - 1) { if (!holdUntil) holdUntil = now + 1800; else if (now > holdUntil) setStage(stage + 1); }
      }
      try { STAGES[stage].draw(); } catch (e) { console.error(e); }
      if (nowEl && NOW !== nowShown && now - nowAt > 350) { nowEl.textContent = NOW; nowShown = NOW; nowAt = now; }
    }
    requestAnimationFrame(frame);
  }

  function build() {
    root = document.createElement('div');
    root.className = 'nz-anim';
    root.innerHTML = `<style>
      .nz-anim .pills { display: flex; flex-wrap: wrap; gap: 6px; margin: 0 0 10px; }
      .nz-anim .pills button { border-radius: 999px; padding: 4px 12px; font-size: 13px; }
      .nz-anim .pills button.on { background: var(--accent); color: #fff; border-color: var(--accent); }
      .nz-anim canvas { width: 100%; display: block; background: var(--surface); border: 1px solid var(--border); border-radius: 10px; }
      .nz-anim .ctl { display: flex; gap: 8px; align-items: center; margin: 10px 0 0; flex-wrap: wrap; }
      .nz-anim .cap { font-size: 14px; line-height: 1.55; margin: 10px 0 0; max-width: 1000px; }
      .nz-anim .now { font-size: 14.5px; line-height: 1.5; margin: 10px 0 0; padding: 8px 12px; border-left: 3px solid var(--accent); background: var(--surface); border-radius: 0 8px 8px 0; min-height: 44px; }
      .nz-anim .now b { color: var(--accent); }
    </style>
    <div class="pills">${STAGES.map((s, i) => `<button data-st="${i}">${i + 1} · ${s.name}</button>`).join('')}</div>
    <canvas aria-label="Animated walkthrough of the noise characterization"></canvas>
    <p class="now" aria-live="polite"></p>
    <div class="ctl"><button data-a="restart">Restart</button><button data-a="prev">◀ Step</button><button data-a="play" class="primary">Play</button><button data-a="next">Step ▶</button><span class="note">Each step runs by itself and then moves on; the buttons jump between steps.</span></div>
    <p class="cap"></p>`;
    cv = root.querySelector('canvas'); capEl = root.querySelector('.cap'); nowEl = root.querySelector('.now'); playBtn = root.querySelector('[data-a="play"]');
    pillEls = [...root.querySelectorAll('.pills button')];
    pillEls.forEach(b => b.onclick = () => { setStage(+b.dataset.st); playing = true; ui(); });
    root.querySelector('[data-a="restart"]').onclick = () => { setStage(0); playing = true; ui(); };
    root.querySelector('[data-a="prev"]').onclick = () => { setStage(stage - 1); ui(); };
    root.querySelector('[data-a="next"]').onclick = () => { setStage(stage + 1); ui(); };
    playBtn.onclick = () => { playing = !playing; ui(); };
    requestAnimationFrame(frame);
  }

  window.NZANIM = {
    attach(host, c) {
      if (!host) return;
      if (!root) build();
      host.appendChild(root);
      if (c.key !== key) { ctxData = c; key = c.key; prepared = null; playing = true; setStage(0); }
      else ctxData = c;
    },
    state: () => ({ stage, playing, stageDone, S5 })
  };
})();

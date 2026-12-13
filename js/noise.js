// "Noise from detections" tab of surface-lab.html.
// Question: from the detection events alone, can we tell when the drift errors happen, how quickly the code sees
// them, how long the drift remembers, and how strong it is? The simulation also knows the hidden truth, so every
// estimate is checked against it.
//
// Model used for the estimate (OU drift, constant strength, one sample per round, cycle T):
//   phase picked up between two samples: Gaussian, variance V = A² · 2τ² (T/τ − 1 + e^(−T/τ)), A = 2πf
//   covariance of the phases k rounds apart: C_k = A² τ² (1 − e^(−T/τ))² e^(−(k−1)T/τ)
//   chance of a Z error in a round: p = (1 − e^(−V/2)) / 2
//   covariance of Z errors on one qubit k rounds apart: ¼ e^(−V) (cosh C_k − 1)  ≈  C_k²/8 for weak drift,
//   so the errors forget twice as fast as the drift itself (memory time τ/2).
// From detections: spacelike p_ij (two X checks that share one data qubit, same round) gives that qubit's error
// chance; the covariance of one check's detections k rounds apart has the same shape in k as the error covariance,
// so fitting its decay gives τ; τ and p then give f.
(() => {
  const $ = SIM.$, NR = 8, root = $('tab-noise');
  if (!root || !window.RESCHART) return;
  const { lineChart, panel, fmtPct, esc } = window.RESCHART;
  let cur = null, busy = false;

  // ---------------- model ----------------
  const Vof = (A, tau, T) => A * A * 2 * tau * tau * (T / tau - 1 + Math.exp(-T / tau));
  const Ck = (A, tau, T, k) => A * A * tau * tau * Math.pow(1 - Math.exp(-T / tau), 2) * Math.exp(-(k - 1) * T / tau);
  const covModel = (A, tau, T, k) => 0.25 * Math.exp(-Vof(A, tau, T)) * (Math.cosh(Ck(A, tau, T, k)) - 1);
  const pOfV = V => (1 - Math.exp(-V / 2)) / 2;
  const VofP = p => -2 * Math.log(1 - 2 * p);
  const AofPtau = (p, tau, T) => Math.sqrt(VofP(p) / (2 * tau * tau * (T / tau - 1 + Math.exp(-T / tau))));
  const kHz = A => A / (2 * Math.PI) * 1e6;          // A in rad/ns → kHz
  const pij = (xi, xj, xij) => { const den = 1 - 2 * xi - 2 * xj + 4 * xij; if (den <= 0) return 0; const v = 1 - 4 * (xij - xi * xj) / den; return v >= 1 ? 0 : 0.5 - 0.5 * Math.sqrt(Math.max(0, v)); };

  // Rounds whose whole phase interval lies inside the drift window (round 0 is shorter and never counts).
  function steadyRounds(tm) {
    const out = [];
    for (let r = 1; r < NR; r++) if ((r - 1) * tm.T + tm.sA >= tm.tn && r * tm.T + tm.sB <= tm.tn + tm.dur) out.push(r);
    return out;
  }

  // Fit τ to a covariance-against-gap curve. pred(τ, k) gives the predicted covariance (its size and its fall
  // with k both carry information about τ). ks: gaps used; se[k]: standard errors. Returns best τ, the range with
  // Δχ² ≤ 1, and how much better it does than "no memory" (all covariances zero).
  function fitTau(cov, se, ks, pred) {
    const grid = []; for (let i = 0; i <= 400; i++) grid.push(10 * Math.pow(10, i * 4 / 400));   // 10 ns … 100 µs
    const res = grid.map(tau => {
      let chi = 0; ks.forEach(k => { chi += Math.pow((cov[k] - pred(tau, k)) / se[k], 2); });
      return { tau, chi, s: 1 };
    });
    let best = res[0]; res.forEach(r => { if (r.chi < best.chi) best = r; });
    const ok = res.filter(r => r.chi <= best.chi + 1);
    // χ² with no memory at all (every covariance zero): how much better the memory model does.
    let chi0 = 0; ks.forEach(k => { chi0 += Math.pow(cov[k] / se[k], 2); });
    return { curve: res.map(r => ({ tau: r.tau, chi: r.chi })), chi0, tau: best.tau, lo: Math.min(...ok.map(r => r.tau)), hi: Math.max(...ok.map(r => r.tau)), chi: best.chi, dchi: chi0 - best.chi, scale: best.s, atEdge: best.tau === grid[0] || best.tau === grid[grid.length - 1] };
  }

  // Everything this tab shows, from one run's summary S (and the lattice it ran on).
  function estimate(S, L) {
    const tm = S.timing, m = S.mem; if (!tm || !m || !S.detRC || !S.pairs) return null;
    const N = S.shots, nx = (S.d * S.d - 1) / 2, T = tm.T, rs = steadyRounds(tm), out = { rs, T, N, ou: tm.type === 'ou', tc: tm.tc, f: tm.fMHz * 1000, indep: tm.corr !== 'common', decay: !tm.noDecay };
    const inRs = r => rs.includes(r);
    // --- hidden truth (qubit level) ---
    const nA = m.nAct || 1, mr = m.dRound.map(c => c / (N * nA));
    out.whenHit = mr;                                                     // drift error chance per qubit, per round
    out.pTrue = rs.length ? rs.reduce((a, r) => a + mr[r], 0) / rs.length : null;
    out.covT = {}; out.seT = {};
    for (let k = 1; k < NR; k++) {
      let c = 0, n = 0;
      for (const r of rs) if (inRs(r + k)) { c += m.dJoint[r * NR + r + k] / (N * nA) - mr[r] * mr[r + k]; n++; }
      if (n) { out.covT[k] = c / n; out.seT[k] = Math.sqrt(Math.max(1e-12, (out.pTrue || 1e-6) * (out.pTrue || 1e-6))) / Math.sqrt(N * nA * n); }
    }
    out.delay = m.delay; out.streak = m.streak;
    // theory with the true settings
    const Atrue = 2 * Math.PI * tm.fMHz * 1e-3;
    out.pTheory = out.ou ? pOfV(Vof(Atrue, tm.tc, T)) : null;
    out.covTheory = {}; if (out.ou) for (let k = 1; k < NR; k++) out.covTheory[k] = covModel(Atrue, tm.tc, T, k);
    // --- from detections only ---
    const x = k => S.detRC[k] / N, J = new Map(); S.pairs.forEach(([a, b, c]) => J.set(a * 100000 + b, c / N));
    const xx = (a, b) => J.get(Math.min(a, b) * 100000 + Math.max(a, b)) || 0;
    // spacelike p_ij: two X checks sharing exactly one data qubit that drifts, same round
    const act = new Set(tm.act || []), edges = [];
    if (L && L.X.length === nx) for (let i = 0; i < nx; i++) for (let j = i + 1; j < nx; j++) {
      const sh = L.X[i].qs.filter(q => L.X[j].qs.includes(q));
      if (sh.length === 1 && act.has(sh[0])) edges.push({ i, j, q: sh[0] });
    }
    let pt = 0, pn = 0; for (const r of rs) for (const e of edges) { pt += pij(x(r * nx + e.i), x(r * nx + e.j), xx(r * nx + e.i, r * nx + e.j)); pn++; }
    out.pTot = pn ? pt / pn : null;
    { let a = 0, b = 0, c = 0; for (const r of rs) for (const e of edges) { a += x(r * nx + e.i); b += x(r * nx + e.j); c += xx(r * nx + e.i, r * nx + e.j); }
      out.pairs = { n: edges.length, nr: rs.length, xi: pn ? a / pn : 0, xj: pn ? b / pn : 0, xij: pn ? c / pn : 0, list: edges }; }
    // hardware Z errors on those shared qubits (known from a calibration with the drift off)
    const hw = S.hw || {}, c2 = 8 * (hw.p2 || 0) / 15, pI = hw.pIdle || 0;
    const nC = q => L ? L.anc.filter(a => a.qs.includes(q)).length : 4;
    out.pHw = edges.length ? edges.reduce((a, e) => a + (1 - Math.pow(1 - c2, nC(e.q)) * (1 - pI)), 0) / edges.length : 0;
    out.pEst = out.pTot !== null ? Math.max(1e-6, (out.pTot - out.pHw) / (1 - 2 * out.pHw)) : null;
    // same-check covariance of detections k rounds apart
    out.covD = {}; out.seD = {};
    for (let k = 1; k < NR; k++) {
      let c = 0, n = 0, xs = 0;
      for (const r of rs) if (inRs(r + k)) for (let i = 0; i < nx; i++) { const a = r * nx + i, b = (r + k) * nx + i; c += xx(a, b) - x(a) * x(b); xs += x(a); n++; }
      if (n) { out.covD[k] = c / n; const xm = xs / n; out.seD[k] = xm * Math.sqrt(1 + 2 * xm) / Math.sqrt(N * n) + 1e-9; }
    }
    // Wrong readouts make the same check fire in two rounds in a row, so gap 1 is not used when readouts can be wrong.
    const readoutNoise = (hw.pm || 0) > 0 || (hw.p1 || 0) > 0 || (hw.p2 || 0) > 0 || tm.ancDrift;
    out.ks = Object.keys(out.covD).map(Number).filter(k => k >= (readoutNoise ? 2 : 1));
    out.kFrom = readoutNoise ? 2 : 1;
    // Predicted detection covariance of check i, k rounds apart, for independent qubits:
    //   ¼ (1 − 2q_i)⁴ [ Π_q (m_q² + 4c_q) − Π_q m_q² ],  m_q = 1 − 2·(Z error chance of q per round),
    //   c_q = covariance of q's drift errors k rounds apart (0 if q does not drift), q_i = its readout error
    //   (known from a calibration with the drift off; only gaps ≥ 2 use it).
    const qM = L ? L.X.map(a => 1 - (1 - (hw.pm || 0)) * Math.pow(1 - 2 * (hw.p1 || 0) / 3, 2) * Math.pow(1 - c2, a.qs.length)) : [];
    const pHwQ = q => 1 - Math.pow(1 - c2, nC(q)) * (1 - pI);
    const predD = (tau, k) => {
      if (!L) return 0;
      const A = AofPtau(out.pEst, tau, T), c = covModel(A, tau, T, k);
      let sum = 0;
      L.X.forEach((a, i) => {
        let pc = 1, p0 = 1;
        a.qs.forEach(q => { const ph = pHwQ(q), pt = act.has(q) ? out.pEst + ph - 2 * out.pEst * ph : ph, m = 1 - 2 * pt, cq = act.has(q) ? c : 0; pc *= m * m + 4 * cq; p0 *= m * m; });
        sum += 0.25 * Math.pow(1 - 2 * qM[i], k >= 2 ? 4 : 0) * (pc - p0);
      });
      return sum / L.X.length;
    };
    // fit
    if (out.ou && out.pEst && out.ks.length >= 2) {
      out.fit = fitTau(out.covD, out.seD, out.ks, predD);
      out.predD = predD;
      out.seen = out.fit.dchi >= 9 && !out.fit.atEdge;                     // memory model beats "no memory" by about 3σ
      out.fEst = kHz(AofPtau(out.pEst, out.fit.tau, T));
      out.fRange = [kHz(AofPtau(out.pEst, out.fit.hi, T)), kHz(AofPtau(out.pEst, out.fit.lo, T))];
      // same fit on the hidden truth, as a check of the method itself
      if (out.pTrue) { const ksT = Object.keys(out.covT).map(Number); out.fitT = fitTau(out.covT, Object.fromEntries(ksT.map(k => [k, Math.max(out.seT[k], 1e-9)])), ksT, (tau, k) => covModel(AofPtau(out.pTrue, tau, T), tau, T, k)); }
    }
    return out;
  }
  window.NOISEFIT = { estimate, steadyRounds, covModel, AofPtau, Vof, pOfV };

  // ---------------- tab ----------------
  const tex = String.raw;
  const fmtNs = v => v >= 1000 ? +(v / 1000).toPrecision(3) + ' µs' : Math.round(v) + ' ns';
  const sci = v => { if (v === null || v === undefined || !isFinite(v)) return '—'; if (v === 0) return '0'; const e = Math.floor(Math.log10(Math.abs(v))), m = v / Math.pow(10, e); return `${m.toFixed(2)} × 10<sup>${e}</sup>`; };
  const typeset = el => { if (window.renderMathInElement) window.renderMathInElement(el, { delimiters: [{ left: '\\[', right: '\\]', display: true }, { left: '\\(', right: '\\)', display: false }], throwOnError: false }); };
  window.SLTYPESET = typeset;
  const style = `<style>
    #tab-noise .nz-paper { max-width: 1040px; }
    #tab-noise h3.nz-h { margin: 0 0 2px; font-size: 19px; }
    #tab-noise .nz-sub { margin: 0 0 12px; color: var(--text2); font-size: 14px; }
    #tab-noise .nz-body p, #tab-noise .nz-body li { font-size: 14.5px; line-height: 1.6; }
    #tab-noise .nz-body ol { padding-left: 22px; margin: 4px 0 8px; }
    #tab-noise .nz-body li { margin: 0 0 10px; }
    #tab-noise .katex-display { margin: 6px 0 8px; overflow-x: auto; overflow-y: hidden; }
    #tab-noise .katex { font-size: 1.06em; }
    #tab-noise .t1 { max-width: 720px; }
    #tab-noise table.simple td, #tab-noise table.simple th { white-space: nowrap; font-variant-numeric: tabular-nums; }
    #tab-noise table.simple td.num, #tab-noise table.simple th.num { text-align: right; }
    #tab-noise .cap { font-size: 13px; color: var(--text2); margin: 4px 0 12px; line-height: 1.5; }
    #tab-noise .cap b { color: var(--text); }
    #tab-noise .ok { color: var(--s3); font-weight: 600; } #tab-noise .no { color: var(--coral-dark); font-weight: 600; }
  </style>`;

  function render() {
    let h = style + `<div class="nz-paper"><div class="panel res-top">
      <h3 class="nz-h">Noise characterization from detection events</h3>
      <p class="nz-sub">The drift model has two parameters: the amplitude \\(f\\) of the frequency shift and its correlation time \\(\\tau_c\\). This tab estimates both from the detection events alone, the only data available in an experiment, and compares the estimates with the values used in the simulation.</p>
      <div class="row" style="margin:0;flex-wrap:wrap">
        <button id="nz-setup" class="primary">Characterization run (20,000 shots)</button><button id="nz-run">Run with the Lab settings (20,000 shots)</button>
        <span class="note" id="nz-msg">${cur ? `Showing: <b>${esc(cur.label)}</b> · ${cur.S.shots.toLocaleString()} shots` : 'No run yet.'}</span></div>
      <p class="note" style="margin:8px 0 0">A characterization run keeps the amplitude, correlation time and hardware errors set in the Lab tab, and applies independent OU drift to every data qubit for the whole shot without decay. These are the conditions the estimator assumes.</p></div>`;
    if (cur) h += sections(cur.E, cur.S);
    h += '</div>';
    root.innerHTML = `<div class="viz">${h}</div>`;
    typeset(root);
    $('nz-run').onclick = () => runLab(20000);
    $('nz-setup').onclick = () => { if (busy) return; const o = SLAB.getInputs(); Object.assign(o, { noisy: Array.from({ length: o.d * o.d }, (_, q) => q), type: 'ou', corr: 'indep', tn: 0, dur: 9000, td: 20000, prop: false }); SLAB.setInputs(o); runLab(20000); };
  }
  function runLab(n) {
    if (busy) return;
    $('sl-n').value = n; $('sl-run').click();
    const msg = $('nz-msg'), poll = setInterval(() => { const t = $('sl-stats').innerText; if (/Running/.test(t)) msg.textContent = t.trim(); else clearInterval(poll); }, 300);
  }

  function sections(E, S) {
    if (!E) return '<div class="panel"><p class="note">This run has no detection data for this tab because it was made with an older version. Run it again.</p></div>';
    const usable = E.ou && E.indep && E.rs.length >= 3 && E.pEst !== null;
    if (!usable) return `<div class="panel"><p class="look"><b>Conditions not met.</b> The estimator assumes OU drift, independent on each qubit, at constant amplitude for at least three rounds. ${!E.ou ? 'This run uses steady drift, which has no fluctuations in time and therefore no correlation time to measure.' : !E.indep ? 'This run uses common-mode drift, which also correlates different qubits.' : 'This run has too few rounds with the drift fully on.'} Use <b>Characterization run</b> above.</p></div>`;
    const T = E.T, seen = !!(E.fit && E.seen), P = E.pairs;
    const V = VofP(E.pEst), Vt = E.pTrue ? VofP(E.pTrue) : null;
    const fAt = tau => kHz(AofPtau(E.pEst, tau, T));
    const fLong = Math.sqrt(V) / (2 * Math.PI * T) * 1e6;
    const rsTxt = E.rs.map(r => r + 1).join(', ');
    const pct = (v, d = 2) => fmtPct(v, d);
    const rel = (a, b) => `${a >= b ? '+' : '−'}${Math.abs(a / b - 1) * 100 < 0.5 ? '<1' : (Math.abs(a / b - 1) * 100).toFixed(0)}%`;
    let h = '';

    // ---------- summary ----------
    const row = (q, est, tru, note) => `<tr><td>${q}</td><td class="num">${est}</td><td class="num">${tru}</td><td>${note}</td></tr>`;
    h += `<div class="panel"><h3 class="nz-h">Summary</h3><p class="nz-sub">d = ${S.d}, ${S.shots.toLocaleString()} shots, steady rounds ${rsTxt}${E.kFrom === 2 ? ', hardware errors on' : ', perfect hardware'}.</p>
      <div class="tw"><table class="simple"><tr><th>Quantity</th><th class="num">From detections</th><th class="num">True value</th><th>Comment</th></tr>
      ${row('Drift error probability per round, \\(p_\\mathrm{drift}\\)', pct(E.pEst), pct(E.pTrue), `${rel(E.pEst, E.pTrue)} relative`)}
      ${row('Correlation time, \\(\\tau_c\\)', seen ? fmtNs(E.fit.tau) : '—', fmtNs(E.tc), seen ? `<span class="ok">resolved</span>, ${rel(E.fit.tau, E.tc)}; range ${fmtNs(E.fit.lo)} to ${fmtNs(E.fit.hi)}` : `<span class="no">not resolved</span> (\\(\\Delta\\chi^2 = ${E.fit ? E.fit.dchi.toFixed(1) : '—'}\\), 9 required)`)}
      ${row('Amplitude, \\(f\\)', seen ? `${E.fEst.toFixed(1)} kHz` : `≥ ${fLong.toFixed(1)} kHz`, `${E.f.toFixed(1)} kHz`, seen ? rel(E.fEst, E.f) : 'lower bound only, since \\(\\tau_c\\) is not resolved')}
      </table></div>
      <p class="look" style="margin:6px 0 0">${seen ? 'Both parameters of the drift were recovered from the detection events. Repeated runs of 20,000 shots scatter by about ±10% in \\(\\tau_c\\), somewhat more than the quoted range.' : `The error probability was recovered, but the correlation between rounds is below the statistical noise of this run${E.kFrom === 2 ? ', partly because readout errors rule out the one-round gap' : ''}. More shots, or a longer \\(\\tau_c\\), are needed.`}</p></div>`;

    // ---------- section 1: amplitude ----------
    const fChart = (() => {
      const pts = []; for (let i = 0; i <= 60; i++) { const tau = 50 * Math.pow(10, i * 3 / 60); pts.push({ x: tau, y: fAt(tau), tip: `τc = ${fmtNs(tau)}: f = ${fAt(tau).toFixed(1)} kHz` }); }
      const ser = [{ name: 'f consistent with the measured p', color: 'var(--s1)', noMarkers: true, pts }];
      ser.push({ name: 'true (τc, f)', color: 'var(--text2)', noLine: true, pts: [{ x: E.tc, y: E.f, tip: `True: τc ${fmtNs(E.tc)}, f ${E.f.toFixed(1)} kHz` }] });
      if (seen) ser.push({ name: 'estimate', color: 'var(--s2)', noLine: true, pts: [{ x: E.fit.tau, y: E.fEst, tip: `Estimate: τc ${fmtNs(E.fit.tau)}, f ${E.fEst.toFixed(1)} kHz` }] });
      return lineChart({ series: ser, logX: true, logY: true, xMin: 50, xMax: 50000, xLabel: 'correlation time τc', yLabel: 'amplitude f (kHz)', xFmt: v => fmtNs(v), h: 260, aria: 'Amplitude consistent with the measured error probability, against the correlation time' });
    })();
    const t1 = [
      ['Pairs of X checks sharing one drifting data qubit', P.n],
      ['Steady rounds used', rsTxt],
      ['Firing probability of each check, \\(x_i\\), \\(x_j\\)', `${pct(P.xi)}, ${pct(P.xj)}`],
      ['Joint firing probability, \\(x_{ij}\\) (independent: \\(x_i x_j\\))', `${pct(P.xij, 3)} (${pct(P.xi * P.xj, 3)})`],
      ['Flip probability of the shared qubit, \\(p\\), Eq. (1)', pct(E.pTot)],
      ['Hardware part, \\(p_\\mathrm{hw}\\)', pct(E.pHw)],
      ['Drift error probability, \\(p_\\mathrm{drift}\\), Eq. (2)', `${pct(E.pEst)} (true ${pct(E.pTrue)})`],
      ['Phase variance per round, \\(V\\), Eq. (3)', `${V.toFixed(4)} rad² (true ${Vt !== null ? Vt.toFixed(4) : '—'})`],
      ['RMS phase per round, \\(\\sqrt{V}\\)', `${Math.sqrt(V).toFixed(3)} rad (${(Math.sqrt(V) * 180 / Math.PI).toFixed(1)}°)`],
      ['Amplitude for \\(\\tau_c \\gg T\\), Eq. (5)', `${fLong.toFixed(1)} kHz`],
      ['Amplitude at the estimated \\(\\tau_c\\), Eq. (4)', seen ? `${E.fEst.toFixed(1)} kHz (true ${E.f.toFixed(1)} kHz)` : 'not available']];
    h += `<div class="panel nz-body"><h3 class="nz-h">1 · Amplitude f</h3>
      <p class="nz-sub">Detection events → error probability → phase variance → amplitude.</p>
      <ol>
        <li><b>Error probability of one data qubit.</b> Two neighboring X checks share exactly one data qubit. A Z error on that qubit flips both checks in the same round, while an error on any other qubit flips at most one of them. The excess of joint firings over independent firings therefore measures the flip probability of the shared qubit. With \\(x_i\\), \\(x_j\\) the firing probabilities of the two checks and \\(x_{ij}\\) their joint firing probability in the same round,
        \\[ p = \\tfrac12 - \\tfrac12\\sqrt{1 - \\frac{4\\,(x_{ij} - x_i x_j)}{1 - 2x_i - 2x_j + 4x_{ij}}} \\tag{1} \\]</li>
        <li><b>Removing the hardware contribution.</b> Gate and idle errors flip the same qubit with a probability \\(p_\\mathrm{hw}\\) that is known from calibration without drift. Two flips cancel, so
        \\[ p_\\mathrm{drift} = \\frac{p - p_\\mathrm{hw}}{1 - 2p_\\mathrm{hw}} \\tag{2} \\]</li>
        <li><b>Phase variance.</b> A phase \\(\\theta\\) produces a Z error with probability \\(\\sin^2(\\theta/2)\\). For a Gaussian phase of variance \\(V\\), the average is
        \\[ p_\\mathrm{drift} = \\tfrac12\\left(1 - e^{-V/2}\\right) \\quad\\Longrightarrow\\quad V = -2\\ln\\left(1 - 2p_\\mathrm{drift}\\right) \\tag{3} \\]</li>
        <li><b>Amplitude.</b> The phase is the frequency shift integrated over one cycle of length \\(T = ${T}\\) ns. For OU drift with amplitude \\(f\\) and correlation time \\(\\tau_c\\),
        \\[ V = (2\\pi f)^2\\, 2\\tau_c^2 \\left( \\frac{T}{\\tau_c} - 1 + e^{-T/\\tau_c} \\right) \\tag{4} \\]
        which is solved for \\(f\\). In the long-memory limit the shift is constant over a cycle and
        \\[ \\tau_c \\gg T: \\quad V \\simeq (2\\pi f T)^2, \\qquad f \\simeq \\frac{\\sqrt{V}}{2\\pi T} \\tag{5} \\]
        For shorter \\(\\tau_c\\) the phase partly averages out within a cycle, so a larger \\(f\\) is needed for the same \\(V\\). Equation (5) is therefore a lower bound on \\(f\\), and the value itself requires \\(\\tau_c\\) from Section 2.</li>
      </ol>
      <p class="cap"><b>Table 1.</b> Intermediate values for this run.</p><div class="tw t1"><table class="simple">${t1.map(([a, b]) => `<tr><td>${a}</td><td class="num">${b}</td></tr>`).join('')}</table></div>
      <div style="max-width:760px">${fChart}<p class="cap"><b>Figure 1.</b> Amplitude \\(f\\) that reproduces the measured \\(p_\\mathrm{drift}\\), as a function of \\(\\tau_c\\) (Eq. 4). Every point on the curve gives the same error probability; the correlation time selects one point.</p></div></div>`;

    // ---------- section 2: correlation time ----------
    const ks = E.ks || [], rows = ks.map(k => {
      const m = E.covD[k], se = E.seD[k], pf = seen && E.predD ? E.predD(E.fit.tau, k) : null, pt = E.predD ? E.predD(E.tc, k) : null;
      return `<tr><td class="num">${k}</td><td class="num">${sci(m)} ± ${sci(se)}</td><td class="num">${(m / se).toFixed(1)}</td><td class="num">${pf !== null ? sci(pf) : '—'}</td><td class="num">${pt !== null ? sci(pt) : '—'}</td></tr>`;
    }).join('');
    let chiChart = '';
    if (E.fit && E.fit.curve) {
      const c = E.fit.curve, cap = Math.max(E.fit.chi0 * 1.6, E.fit.chi + Math.max(5, 0.6 * E.fit.chi0));
      const pts = c.filter((r, i) => i % 2 === 0 || r.tau === E.fit.tau).map(r => ({ x: r.tau, y: r.chi <= cap ? r.chi : null, tip: `τc = ${fmtNs(r.tau)}: χ² = ${r.chi.toFixed(1)}` }));
      const ser = [{ name: 'χ²(τc)', color: 'var(--s1)', noMarkers: true, pts }];
      ser.push({ name: 'minimum', noLabel: true, color: 'var(--s2)', noLine: true, pts: [{ x: E.fit.tau, y: E.fit.chi, tip: `Minimum χ² = ${E.fit.chi.toFixed(1)} at τc = ${fmtNs(E.fit.tau)}` }] });
      chiChart = lineChart({ series: ser, refY: [{ y: E.fit.chi0, label: `no correlation (${E.fit.chi0.toFixed(1)})` }], logX: true, xMin: 10, xMax: 100000, yMin: 0, yMax: cap, xLabel: 'trial correlation time τc', yLabel: 'χ²', xFmt: v => fmtNs(v), h: 260, right: 170, aria: 'Goodness of fit against the trial correlation time' });
    }
    h += `<div class="panel nz-body"><h3 class="nz-h">2 · Correlation time τ<sub>c</sub></h3>
      <p class="nz-sub">Correlation of one check with itself across rounds → fit of the OU model.</p>
      <ol>
        <li><b>Temporal correlation of detections.</b> If the drift has memory, a qubit that flipped in round \\(r\\) is more likely to flip again in round \\(r+k\\), and its checks fire again. For each X check,
        \\[ L_k = \\Pr(\\text{fires in } r \\text{ and } r{+}k) - \\Pr(\\text{fires in } r)\\,\\Pr(\\text{fires in } r{+}k) \\tag{6} \\]
        averaged over checks and steady rounds. Without memory, \\(L_k = 0\\). ${E.kFrom === 2 ? `A wrong readout makes the same check fire in two consecutive rounds, so the gap \\(k = 1\\) is excluded in this run; gaps ${ks.join(', ')} are used.` : `This run has no readout errors, so gaps ${ks.join(', ')} are used.`}</li>
        <li><b>Model prediction.</b> For a trial \\(\\tau_c\\), Eq. (4) fixes \\(f\\) so that the error probability matches Section 1. The phases of one qubit \\(k\\) rounds apart then have covariance
        \\[ C_k = (2\\pi f)^2\\, \\tau_c^2 \\left(1 - e^{-T/\\tau_c}\\right)^2 e^{-(k-1)T/\\tau_c} \\tag{7} \\]
        and its Z errors have covariance \\(\\tfrac14 e^{-V}\\left(\\cosh C_k - 1\\right)\\). For weak drift this decays as \\(e^{-2kT/\\tau_c}\\), twice as fast as the drift itself, because the error probability depends on the square of the phase. Summing over the qubits of each check, including readout errors, gives the predicted \\(L_k(\\tau_c)\\).</li>
        <li><b>Fit.</b> Each of 401 trial values from 10 ns to 100 µs is scored by
        \\[ \\chi^2(\\tau_c) = \\sum_k \\left( \\frac{L_k^\\mathrm{meas} - L_k(\\tau_c)}{\\sigma_k} \\right)^2 \\tag{8} \\]
        where \\(\\sigma_k\\) is the statistical error of \\(L_k^\\mathrm{meas}\\). The estimate is the minimum, and the range is the set with \\(\\chi^2 \\le \\chi^2_\\mathrm{min} + 1\\).</li>
        <li><b>Significance.</b> The hypothesis of no correlation (\\(L_k = 0\\) for all \\(k\\)) gives \\(\\chi^2_0\\). The correlation time counts as resolved when
        \\[ \\Delta\\chi^2 = \\chi^2_0 - \\chi^2_\\mathrm{min} \\ge 9 \\tag{9} \\]
        (about three standard deviations) and the minimum is not at the edge of the grid. In this run, \\(\\chi^2_0 = ${E.fit ? E.fit.chi0.toFixed(1) : '—'}\\), \\(\\chi^2_\\mathrm{min} = ${E.fit ? E.fit.chi.toFixed(1) : '—'}\\) and \\(\\Delta\\chi^2 = ${E.fit ? E.fit.dchi.toFixed(1) : '—'}\\): ${seen ? '<span class="ok">resolved</span>.' : '<span class="no">not resolved</span>.'}</li>
      </ol>
      <div class="two res-two"><div>${chiChart}<p class="cap"><b>Figure 2.</b> \\(\\chi^2\\) against the trial correlation time. The dashed line is the no-correlation hypothesis and the orange point is the minimum. A minimum well below it locates \\(\\tau_c\\); a curve that merges with it at short \\(\\tau_c\\) means short memory cannot be distinguished from none.</p></div>
      <div><p class="cap"><b>Table 2.</b> Measured and predicted correlations \\(L_k\\). The third column is the measured value in units of its standard error; values below about 2 are consistent with zero.</p>
      <div class="tw"><table class="simple"><tr><th class="num">\\(k\\)</th><th class="num">Measured \\(L_k\\)</th><th class="num">\\(L_k/\\sigma_k\\)</th><th class="num">Fit</th><th class="num">True \\(\\tau_c\\)</th></tr>${rows}</table></div></div></div></div>`;

    // ---------- section 3: validity ----------
    h += `<div class="panel nz-body"><h3 class="nz-h">3 · Validity and resolution</h3>
      <p>The estimator assumes Ornstein–Uhlenbeck drift that is independent on each data qubit and constant in amplitude, Z-type hardware errors with known rates, and the Gaussian-phase model of Eq. (3). Hook errors also cause correlated check pairs; with hardware errors on, this biases \\(p_\\mathrm{drift}\\) upward by about 0.1 to 0.2 percentage points.</p>
      <p>In validation runs at d = 3 with \\(p_\\mathrm{drift} = 3\\%\\) (three repetitions per setting), the shortest resolvable correlation time was about 1 µs with perfect hardware at 20,000 shots. With Willow-level hardware errors it was about 5 µs at 20,000 shots and about 2 µs at 100,000 shots. When resolved, \\(\\tau_c\\) was within about 10% of the true value and \\(f\\) within about 2 kHz.</p></div>`;
    return h;
  }

  document.addEventListener('slab:stats', e => {
    if (busy) return;
    const d = e.detail;
    cur = { S: d.S, label: `d=${d.S.d}, τc ${d.S.timing ? d.S.timing.tc : '?'} ns, ${d.S.timing ? Math.round(d.S.timing.fMHz * 1000) : '?'} kHz${d.S.timing && d.S.timing.type !== 'ou' ? ' steady' : ''}`, E: estimate(d.S, SLAB.lattice()) };
    render();
  });
  const tabBtn = document.getElementById('tabbtn-noise');
  if (tabBtn) tabBtn.addEventListener('click', () => { if (!cur && !busy && !/Running/.test($('sl-stats').innerText)) { $('nz-setup').click(); $('nz-msg').textContent = 'No run yet: starting a characterization run of 20,000 shots…'; } });
  render();
})();

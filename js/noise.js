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
  let cur = null, busy = false, rc = null, rcView = { shot: 0, q: null };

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

  // ---------------- discussion, resolution analysis, run record ----------------
  // Expected Δχ² for "true model vs no memory" at a trial τc, with this run's statistical errors.
  function expectedDchi(E, tau) { if (!E.predD) return 0; return (E.ks || []).reduce((a, k) => a + Math.pow(E.predD(tau, k) / E.seD[k], 2), 0); }
  function resolutionInfo(E, S) {
    const exp = expectedDchi(E, E.tc), need = exp > 0 ? Math.ceil(S.shots * 9 / exp / 1000) * 1000 : Infinity;
    let tauMin = null; for (let i = 0; i <= 200; i++) { const t = 10 * Math.pow(10, i * 4 / 200); if (expectedDchi(E, t) >= 9) { tauMin = t; break; } }
    return { exp, need, tauMin };
  }
  function discussion(E, S, seen, fLong) {
    const hw = E.kFrom === 2;
    const pTxt = `The drift error probability per round was recovered as ${fmtPct(E.pEst, 2)} against a true ${fmtPct(E.pTrue, 2)}${hw ? '; the small excess is expected, because hook errors also produce correlated check pairs and are not subtracted' : ''}.`;
    if (seen) {
      const dt = (E.fit.tau / E.tc - 1) * 100, df = E.fEst - E.f;
      return `${pTxt} The correlation time was resolved with \\(\\Delta\\chi^2 = ${E.fit.dchi.toFixed(1)}\\) (threshold 9): \\(\\hat\\tau_c\\) = ${fmtNs(E.fit.tau)}, ${Math.abs(dt) < 1 ? 'within 1% of' : Math.abs(dt).toFixed(0) + '% ' + (dt >= 0 ? 'above' : 'below')} the true ${fmtNs(E.tc)}, and \\(\\hat f = ${E.fEst.toFixed(1)}\\) kHz, ${Math.abs(df).toFixed(1)} kHz ${df >= 0 ? 'above' : 'below'} the true ${E.f.toFixed(1)} kHz. ${Math.abs(dt) <= 10 ? 'This is within the run-to-run scatter of about ±10% seen in validation runs.' : Math.abs(dt) <= 25 ? 'This is larger than the typical run-to-run scatter of about ±10% seen in validation runs but within about twice it, so it is still consistent with statistical fluctuation; repeating the run would narrow it.' : 'This is well outside the run-to-run scatter of about ±10% seen in validation runs; the run should be repeated, and the deviation reported, before the value is used.'} Both parameters of the drift were therefore recovered from the detection events alone.`;
    }
    const R = resolutionInfo(E, S);
    return `${pTxt} The correlation time was not resolved (\\(\\Delta\\chi^2 = ${E.fit ? E.fit.dchi.toFixed(1) : '—'}\\), threshold 9). At the true \\(\\tau_c\\) = ${fmtNs(E.tc)} the model predicts an expected \\(\\Delta\\chi^2\\) of only ${R.exp < 0.1 ? R.exp.toPrecision(2) : R.exp.toFixed(1)} for ${S.shots.toLocaleString()} shots, so this outcome is expected rather than a failure of the estimator. Without \\(\\tau_c\\), only a lower bound on the amplitude can be given, \\(f \\ge ${fLong.toFixed(1)}\\) kHz (Eq. 5). The panel below explains the cause and what would be needed to resolve it.`;
  }
  function whyPanel(E, S) {
    if (!E.predD) return '';
    const R = resolutionInfo(E, S), hw = E.kFrom === 2, T = E.T;
    const rows = [1, 2, 3, 4, 5, 6].filter(k => E.covD[k] !== undefined).map(k => {
      const used = (E.ks || []).includes(k), pr = E.predD(E.tc, k), z = pr / E.seD[k];
      const fade = Math.exp(-2 * k * T / E.tc);
      return `<tr><td class="num">${k}</td><td class="num">${fade >= 1e-4 ? (100 * fade).toPrecision(2) + '%' : sci(100 * fade) + '%'}</td><td class="num">${sci(pr)}</td><td class="num">${sci(E.covD[k])} ± ${sci(E.seD[k])}</td><td class="num">${used ? z.toFixed(2) : '—'}</td><td>${used ? 'used' : 'excluded (readout)'}</td></tr>`;
    }).join('');
    return `<div class="panel nz-body"><h3 class="nz-h">Why \\(\\tau_c\\) was not resolved in this run</h3>
      <p class="nz-sub">The correlation between rounds that the true drift produces is smaller than the statistical error of this run.</p>
      <ol>
        <li><b>The memory fades between measurements.</b> Stabilizers are measured once per cycle, \\(T = ${T}\\) ns. For weak drift, the correlation of drift errors \\(k\\) rounds apart falls as \\(e^{-2kT/\\tau_c}\\), twice as fast as the drift itself, because the error probability depends on the square of the phase. With \\(\\tau_c\\) = ${fmtNs(E.tc)}, little correlation survives to the next measurement (second column of Table 4).</li>
        ${hw ? `<li><b>Readout errors remove the strongest gap.</b> A wrong readout makes the same check fire in two consecutive rounds, which mimics memory. The one-round gap, which carries the largest correlation, is therefore excluded, and the fit relies on gaps of two or more rounds.</li>` : ''}
        <li><b>The remaining signal is below the statistical noise.</b> With ${S.shots.toLocaleString()} shots, the statistical error of each measured correlation is about \\(${E.seD[(E.ks || [2])[0]] ? E.seD[(E.ks || [2])[0]].toExponential(1).replace('e', '\\times 10^{') + '}' : '—'}\\). The expected significance of each usable gap (fifth column) is well below one standard error, so short memory cannot be distinguished from none. The estimator then reports "not resolved" rather than a value.</li>
      </ol>
      <p class="cap"><b>Table 4.</b> Expected and measured correlation \\(L_k\\) at each gap, for the true \\(\\tau_c\\). "Fade" is \\(e^{-2kT/\\tau_c}\\); "expected significance" is the predicted \\(L_k\\) divided by its statistical error \\(\\sigma_k\\). ${hw ? 'The excluded one-round gap is dominated by readout errors, which is why its measured value is far above the drift prediction.' : ''}</p>
      <div class="tw"><table class="simple"><tr><th class="num">Gap \\(k\\)</th><th class="num">Fade</th><th class="num">Predicted \\(L_k\\) at true \\(\\tau_c\\)</th><th class="num">Measured \\(L_k \\pm \\sigma_k\\)</th><th class="num">Expected significance</th><th>Status</th></tr>${rows}</table></div>
      <p style="margin-top:10px"><b>What would resolve it.</b> The expected \\(\\Delta\\chi^2\\) at the true \\(\\tau_c\\) is ${R.exp < 0.1 ? R.exp.toPrecision(2) : R.exp.toFixed(2)}; it grows in proportion to the number of shots, and 9 is required. ${isFinite(R.need) ? `About <b>${R.need >= 1e6 ? (R.need / 1e6).toPrecision(2) + ' million' : Number(R.need.toPrecision(2)).toLocaleString()} shots</b> would therefore be needed at these settings, ${Math.round(R.need / S.shots).toLocaleString()} times this run.` : 'No feasible number of shots would resolve it at these settings.'} With the present ${S.shots.toLocaleString()} shots, the shortest correlation time this run could have resolved is about <b>${R.tauMin ? fmtNs(R.tauMin) : 'beyond the range tested'}</b>. A shorter measurement cycle, lower readout error, or a stronger drift would also lower this limit.</p>
      <p class="note">These figures are model predictions using this run's measured statistical errors; the expected \\(\\Delta\\chi^2\\) is an average, so individual runs near the threshold can fall on either side.</p></div>`;
  }
  const INPUT_LABELS = [['d', 'Code distance d'], ['T', 'Cycle time T (ns)'], ['type', 'Drift type'], ['tc', 'Correlation time τc (ns)'], ['f_MHz', 'Amplitude f (MHz)'], ['corr', 'Correlation between qubits'], ['noisy', 'Drifting data qubits'], ['tn', 'Drift onset tn (ns)'], ['dur', 'Drift duration (ns)'], ['td', 'Decay time td (ns)'], ['ancdrift', 'Drift on ancillas'], ['prop', 'Spatial spreading'], ['pm', 'Measurement error (incl. reset)'], ['p2', 'Two-qubit gate error'], ['p1', 'Single-qubit gate error'], ['T2_us', 'T2 (µs), 0 = off'], ['hook', 'Hook errors'], ['reset', 'Reset (ns)'], ['h', 'Hadamard (ns)'], ['cnot', 'CNOT layer (ns)'], ['ro', 'Readout (ns)'], ['delay', 'Decoder latency (ns)']];
  function recordObject(E, S) {
    const inp = cur.inputs || {}, nx = S.detRC.length / S.rounds;
    return { generated: new Date().toISOString(), page: location.href, model: 'Surface Code Lab, rotated surface code, X checks, OU frequency drift', shots: S.shots, rounds: S.rounds,
      inputs: inp, timing: S.timing, hardware: S.hw,
      data: { detectionCounts: Array.from({ length: nx }, (_, i) => Array.from({ length: S.rounds }, (_, r) => S.detRC[r * nx + i])), detectionCountsIndex: 'detectionCounts[check][round] = shots in which that X check produced a detection event',
        pairCounts: S.pairs, pairCountsIndex: 'each entry [a, b, n]: detectors a, b (index = round * nChecks + check) both fired in n shots' },
      estimates: { steadyRounds: E.rs.map(r => r + 1), pairs: E.pairs, pFlipFromPairs: E.pTot, pHardware: E.pHw, pDrift: E.pEst, gapsUsed: E.ks, correlation: E.covD, correlationError: E.seD,
        fit: E.fit ? { tau_ns: E.fit.tau, range_ns: [E.fit.lo, E.fit.hi], chi2Min: E.fit.chi, chi2NoMemory: E.fit.chi0, deltaChi2: E.fit.dchi, resolved: !!E.seen } : null, f_kHz: E.seen ? E.fEst : null },
      truth: { tau_ns: E.tc, f_kHz: E.f, pDrift: E.pTrue } };
  }
  function recordPanel(E, S) {
    const inp = cur.inputs || {}, nx = S.detRC.length / S.rounds, names = SLAB.lattice().X.map(a => a.name);
    const fmtV = (k, v) => Array.isArray(v) ? (v.length ? v.map(q => 'D' + (q + 1)).join(', ') : 'none') : typeof v === 'boolean' ? (v ? 'on' : 'off') : k === 'type' ? ({ ou: 'Ornstein–Uhlenbeck', steady: 'steady' }[v] || v) : k === 'corr' ? ({ indep: 'independent', common: 'common-mode' }[v] || v) : k === 'f_MHz' ? `${(+v).toPrecision(4)} (${(v * 1000).toFixed(1)} kHz)` : ['pm', 'p2', 'p1'].includes(k) ? `${(100 * v).toPrecision(3)}%` : String(v);
    const inRows = INPUT_LABELS.filter(([k]) => inp[k] !== undefined).map(([k, l]) => `<tr><td>${l}</td><td class="num">${esc(fmtV(k, inp[k]))}</td></tr>`).join('');
    const det = names.map((n, i) => `<tr><td>${n}</td>${Array.from({ length: S.rounds }, (_, r) => `<td class="num">${S.detRC[r * nx + i].toLocaleString()}</td>`).join('')}</tr>`).join('');
    return `<div class="panel nz-body"><h3 class="nz-h">Run record</h3>
      <p class="nz-sub">Every input and every number the estimates are computed from, so the result can be checked independently.</p>
      <div class="row" style="margin:0 0 10px;flex-wrap:wrap"><button id="nz-rec-json">Download the full record (JSON)</button><button id="nz-rec-csv">Download detection counts (CSV)</button>
        <span class="note">The JSON holds the inputs, hardware rates, detection and pair counts, all intermediate estimates and the true values.</span></div>
      <div><p class="cap"><b>Table 5.</b> Inputs of this run (${S.shots.toLocaleString()} shots, ${S.rounds} rounds).</p><div class="tw t1"><table class="simple">${inRows}</table></div></div>
      <div style="margin-top:14px"><p class="cap"><b>Table 6.</b> Shots in which each X check produced a detection event, by round. Rounds ${E.rs.map(r => r + 1).join(', ')} are the steady rounds used by the estimator.</p>
      <div class="tw"><table class="simple"><tr><th>Check</th>${Array.from({ length: S.rounds }, (_, r) => `<th class="num">R${r + 1}</th>`).join('')}</tr>${det}</table></div></div></div>`;
  }
  function wireRecord() {
    const j = $('nz-rec-json'), c = $('nz-rec-csv'); if (!j || !cur || !cur.E) return;
    const E = cur.E, S = cur.S, stamp = `d${S.d}_tau${E.tc}_${S.shots}shots`;
    j.onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(recordObject(E, S), null, 1)], { type: 'application/json' })); a.download = `noise_characterization_${stamp}.json`; a.click(); URL.revokeObjectURL(a.href); };
    c.onclick = () => { const nx = S.detRC.length / S.rounds, names = SLAB.lattice().X.map(a => a.name); const lines = ['check,' + Array.from({ length: S.rounds }, (_, r) => 'R' + (r + 1)).join(',') + ',shots']; names.forEach((n, i) => lines.push(n + ',' + Array.from({ length: S.rounds }, (_, r) => S.detRC[r * nx + i]).join(',') + ',' + S.shots)); window.RESCHART.download(`detection_counts_${stamp}.csv`, lines.join('\n')); };
  }

  // ---------------- reconstruction check ----------------
  // Replays shots twice with the SAME random numbers: once with the true drift (τc, f) and once with the drift
  // rebuilt from the estimates. Any difference then comes from the parameters alone. Only possible in simulation.
  const mulberry = seed => () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const RC_SHOTS = 2000, RC_KEEP = 40;
  function paramsFor(base, tau, fMHz) {
    const fs = $('sl-f'), st = fs.step, mx = fs.max; fs.step = 'any'; fs.max = 50;
    const o = Object.assign({}, base, { tc: tau, f_MHz: fMHz }); SLAB.setInputs(o); const p = SLAB.P();
    fs.step = st; fs.max = mx; return p;
  }
  async function runRecon() {
    if (busy || !cur || !cur.E || !cur.E.seen) return;
    busy = true; rc = { running: true, done: 0 }; render();
    const E = cur.E, base = cur.inputs, saved = SLAB.getInputs();
    let pT, pR, pH;
    const fHalf = AofPtau(E.pTrue, E.tc / 2, E.T) / (2 * Math.PI) * 1e3;   // MHz: same error probability, half the memory
    try { pT = paramsFor(base, E.tc, base.f_MHz); pR = paramsFor(base, E.fit.tau, E.fEst / 1000); pH = paramsFor(base, E.tc / 2, fHalf); }
    finally { SLAB.setInputs(saved); }
    const nq = pT.d * pT.d, act = pT.active, R0 = Math.random, own = cur.S.seed !== undefined, seed0 = own ? cur.S.seed : 1000;
    const flat = sh => { const a = []; sh.d.forEach(row => { for (let i = 0; i < row.length; i++) a.push(row[i] ? 1 : 0); }); return a; };
    const zf = sh => { const a = []; sh.dflips.forEach(row => { for (const q of act) a.push(row[q] ? 1 : 0); }); return a; };
    const mk = () => ({ sxy: 0, sxx: 0, syy: 0, sx: 0, sy: 0, n: 0, sdd: 0, zI: 0, zU: 0, dI: 0, dU: 0, same: 0, logic: 0 });
    const acc = { rebuilt: mk(), half: mk(), unrelated: mk() }, keep = [];
    const add = (c, A, B) => {
      for (let r = 0; r < A.phases.length; r++) for (const q of act) { const x = A.phases[r][q], y = B.phases[r][q]; c.sx += x; c.sy += y; c.sxx += x * x; c.syy += y * y; c.sxy += x * y; c.sdd += (x - y) * (x - y); c.n++; }
      const za = zf(A), zb = zf(B); for (let j = 0; j < za.length; j++) { if (za[j] && zb[j]) c.zI++; if (za[j] || zb[j]) c.zU++; }
      const da = flat(A), db = flat(B); let same = 1; for (let j = 0; j < da.length; j++) { if (da[j] && db[j]) c.dI++; if (da[j] || db[j]) c.dU++; if (da[j] !== db[j]) same = 0; }
      c.same += same; c.logic += A.fail === B.fail ? 1 : 0;
    };
    try {
      for (let i = 0; i < RC_SHOTS; i++) {
        Math.random = mulberry(seed0 + i); const A = SLAB.shot(pT, false);
        Math.random = mulberry(seed0 + i); const B = SLAB.shot(pR, false);
        Math.random = mulberry(seed0 + i); const Hh = SLAB.shot(pH, false);
        Math.random = mulberry(seed0 + 7919 * (i + 1) + 13); const U = SLAB.shot(pT, false);
        add(acc.rebuilt, A, B); add(acc.half, A, Hh); add(acc.unrelated, A, U);
        if (i < RC_KEEP) keep.push({ H: { ph: Hh.phases.map(r => Array.from(r)) }, A: { ph: A.phases.map(r => Array.from(r)), d: A.d.map(r => Array.from(r)), z: A.dflips.map(r => Array.from(r)), fail: A.fail }, B: { ph: B.phases.map(r => Array.from(r)), d: B.d.map(r => Array.from(r)), z: B.dflips.map(r => Array.from(r)), fail: B.fail } });
        if (i % 200 === 199) { Math.random = R0; rc.done = i + 1; const m = $('nz-rc-msg'); if (m) m.textContent = `Replaying shots… ${i + 1} of ${RC_SHOTS}`; await new Promise(res => setTimeout(res, 0)); }
      }
    } finally { Math.random = R0; busy = false; }
    const sum = c => { const mx = c.sx / c.n, my = c.sy / c.n, cov = c.sxy / c.n - mx * my, vx = c.sxx / c.n - mx * mx, vy = c.syy / c.n - my * my;
      return { corr: cov / Math.sqrt(vx * vy), rmsA: Math.sqrt(c.sxx / c.n), rmsB: Math.sqrt(c.syy / c.n), rmsD: Math.sqrt(c.sdd / c.n), zJ: c.zU ? c.zI / c.zU : 1, dJ: c.dU ? c.dI / c.dU : 1, same: c.same / RC_SHOTS, logic: c.logic / RC_SHOTS }; };
    rc = { shots: RC_SHOTS, own, act, nx: SLAB.lattice().X.length, names: SLAB.lattice().X.map(a => a.name), tauR: E.fit.tau, fR: E.fEst, rebuilt: sum(acc.rebuilt), half: sum(acc.half), unrelated: sum(acc.unrelated), keep };
    if (rcView.q === null || !act.includes(rcView.q)) rcView.q = act.includes(4) ? 4 : act[0];
    render();
  }
  function wireRecon() {
    const b = $('nz-rc-run'); if (b) b.onclick = () => runRecon();
    const sSel = $('nz-rc-shot'), qSel = $('nz-rc-q');
    if (sSel) sSel.onchange = () => { rcView.shot = +sSel.value; render(); };
    if (qSel) qSel.onchange = () => { rcView.q = +qSel.value; render(); };
    if (cur && cur.E && cur.E.seen && !rc && !busy) setTimeout(() => { if (!rc && !busy) runRecon(); }, 50);
  }
  function syndromeGrid(K, names) {
    const NRr = K.A.d.length, nx = names.length, cw = 46, ch = 24, x0 = 70, y0 = 24, W = x0 + NRr * cw + 10, H = y0 + nx * ch + 8;
    let g = '';
    for (let r = 0; r < NRr; r++) g += `<text x="${x0 + r * cw + cw / 2}" y="16" text-anchor="middle" font-size="11" fill="var(--text2)">R${r + 1}</text>`;
    for (let i = 0; i < nx; i++) {
      g += `<text x="${x0 - 8}" y="${y0 + i * ch + 16}" text-anchor="end" font-size="11" fill="var(--text2)">${esc(names[i])}</text>`;
      for (let r = 0; r < NRr; r++) {
        const a = K.A.d[r][i], b = K.B.d[r][i], x = x0 + r * cw + 3, y = y0 + i * ch + 3, w = cw - 6, hh = ch - 6;
        const st = a && b ? ['both', 'var(--s1)', 1, 'fired in both'] : a ? ['true', 'var(--coral)', 1, 'fired only with the true noise'] : b ? ['rebuilt', 'var(--amber, #d9a400)', 1, 'fired only with the rebuilt noise'] : ['none', 'var(--neutral)', 1, 'fired in neither'];
        g += `<rect x="${x}" y="${y}" width="${w}" height="${hh}" rx="3" fill="${st[1]}" fill-opacity="${st[0] === 'none' ? 0.6 : 0.85}"><title>${esc(names[i])}, round ${r + 1}: ${st[3]}</title></rect>`;
      }
    }
    return `<svg viewBox="0 0 ${W} ${H}" style="max-width:${W}px" role="img" aria-label="Detection events by check and round, true against rebuilt noise">${g}</svg>`;
  }
  function reconSection(E) {
    let h = `<div class="panel nz-body"><h3 class="nz-h">3 · Reconstruction check</h3>
      <p class="nz-sub">Does noise rebuilt from the estimates reproduce the original, round by round?</p>
      <p>The estimates \\(\\hat\\tau_c\\) and \\(\\hat f\\) define a rebuilt drift. ${cur.S.seed !== undefined ? `Every shot of this run was generated from a recorded seed (${cur.S.seed}), so its shots can be regenerated exactly. The first ${RC_SHOTS.toLocaleString()} shots <b>of this run</b>, with the true drift that produced its detection events, are compared with the same shots replayed with the rebuilt drift (\\(\\hat\\tau_c\\), \\(\\hat f\\)), using the <b>same random numbers</b>.` : `This run has no recorded seed, so ${RC_SHOTS.toLocaleString()} new shots are generated with the true drift and replayed with the rebuilt drift (\\(\\hat\\tau_c\\), \\(\\hat f\\)), using the <b>same random numbers</b>.`} Any difference between the two therefore comes from the parameters alone. As a reference, each shot is also run with the true drift and <b>different</b> random numbers, which shows how far apart two unrelated realizations of the same noise are. This replay is possible only in simulation; in an experiment the noise cannot be repeated.</p>
      <p>Events are compared by their overlap: of the events that occur in either run, the share that occur in both,
      \\[ J = \\frac{|A \\cap B|}{|A \\cup B|} \\tag{10} \\]</p>
      <div class="row" style="margin:6px 0 10px;flex-wrap:wrap"><button id="nz-rc-run">${rc && !rc.running ? 'Run the replay again' : `Replay ${RC_SHOTS.toLocaleString()} shots`}</button><span class="note" id="nz-rc-msg">${rc && rc.running ? 'Replaying shots…' : rc ? `${rc.shots.toLocaleString()} shots replayed: true drift τc = ${fmtNs(E.tc)}, f = ${E.f.toFixed(1)} kHz; rebuilt τc = ${fmtNs(rc.tauR)}, f = ${rc.fR.toFixed(1)} kHz.` : ''}</span></div>`;
    if (!rc || rc.running) return h + '</div>';
    const R = rc.rebuilt, Hf = rc.half, U = rc.unrelated, deg = v => (v * 180 / Math.PI).toFixed(1) + '°', pc = v => (100 * v).toFixed(1) + '%';
    const t3 = [
      ['Correlation of the phase per round with the true drift', R.corr.toFixed(4), Hf.corr.toFixed(4), U.corr.toFixed(3)],
      ['RMS phase per round (true drift: ' + deg(R.rmsA) + ')', deg(R.rmsB), deg(Hf.rmsB), deg(U.rmsB)],
      ['RMS difference from the true phase per round', deg(R.rmsD), deg(Hf.rmsD), deg(U.rmsD)],
      ['Drift Z errors matched, \\(J\\)', pc(R.zJ), pc(Hf.zJ), pc(U.zJ)],
      ['Detection events matched, \\(J\\)', pc(R.dJ), pc(Hf.dJ), pc(U.dJ)],
      ['Shots with identical detection events', pc(R.same), pc(Hf.same), pc(U.same)],
      ['Shots with the same logical outcome', pc(R.logic), pc(Hf.logic), pc(U.logic)]];
    h += `<p class="cap"><b>Table 3.</b> Each run compared with the true drift, over all drifting qubits, rounds and ${rc.shots.toLocaleString()} shots. <b>Rebuilt</b>: the estimated \\(\\hat\\tau_c\\), \\(\\hat f\\), same random numbers. <b>\\(\\tau_c\\) halved</b>: a deliberately wrong drift with half the true memory and the same error probability, same random numbers; it shows how much a wrong estimate would change the outcome. <b>Unrelated run</b>: the true drift with different random numbers.</p>
      <div class="tw t1"><table class="simple"><tr><th>Quantity</th><th class="num">Rebuilt</th><th class="num">\\(\\tau_c\\) halved</th><th class="num">Unrelated run</th></tr>${t3.map(([a, b, c, d]) => `<tr><td>${a}</td><td class="num">${b}</td><td class="num">${c}</td><td class="num">${d}</td></tr>`).join('')}</table></div>`;
    const K = rc.keep[Math.min(rcView.shot, rc.keep.length - 1)], q = rcView.q;
    const shotOpts = rc.keep.map((k, i) => `<option value="${i}"${i === rcView.shot ? ' selected' : ''}>Shot ${i + 1}</option>`).join('');
    const qOpts = rc.act.map(qq => `<option value="${qq}"${qq === q ? ' selected' : ''}>D${qq + 1}</option>`).join('');
    const NRr = K.A.ph.length, rd = v => v * 180 / Math.PI;
    const zTxt = (k, r) => k.z[r][q] ? ', Z error' : '';
    const ser = [
      { name: 'true drift', color: 'var(--text2)', width: 7, opacity: 0.3, noMarkers: true, pts: Array.from({ length: NRr }, (_, r) => ({ x: r + 1, y: rd(K.A.ph[r][q]), tip: `Round ${r + 1}, true drift: ${rd(K.A.ph[r][q]).toFixed(1)}°${zTxt(K.A, r)}` })) },
      { name: 'rebuilt drift', color: 'var(--s1)', pts: Array.from({ length: NRr }, (_, r) => ({ x: r + 1, y: rd(K.B.ph[r][q]), tip: `Round ${r + 1}, rebuilt drift: ${rd(K.B.ph[r][q]).toFixed(1)}°${zTxt(K.B, r)}` })) },
      { name: 'τc halved', color: 'var(--coral)', dash: true, noMarkers: true, pts: Array.from({ length: NRr }, (_, r) => ({ x: r + 1, y: rd(K.H.ph[r][q]), tip: `Round ${r + 1}, τc halved: ${rd(K.H.ph[r][q]).toFixed(1)}°` })) }];
    const ys = ser.flatMap(s => s.pts.map(p => Math.abs(p.y))), ym = Math.max(10, ...ys) * 1.15;
    const zRounds = k => k.z.map((row, r) => row[q] ? r + 1 : null).filter(Boolean).join(', ') || 'none';
    let agree = 0, tot = 0; for (let r = 0; r < NRr; r++) for (let i = 0; i < rc.nx; i++) { if (K.A.d[r][i] || K.B.d[r][i]) { tot++; if (K.A.d[r][i] && K.B.d[r][i]) agree++; } }
    h += `<div class="row" style="margin:14px 0 4px;flex-wrap:wrap"><label for="nz-rc-shot">Shot</label><select id="nz-rc-shot">${shotOpts}</select><label for="nz-rc-q">Data qubit</label><select id="nz-rc-q">${qOpts}</select><span class="note">The first ${rc.keep.length} replayed shots can be inspected.</span></div>
      <div style="max-width:780px">${lineChart({ series: ser, xMin: 1, xMax: NRr, xTicks: Array.from({ length: NRr }, (_, r) => r + 1), yMin: -ym, yMax: ym, yMinFixed: true, xLabel: 'round', yLabel: 'phase per round (degrees)', xFmt: v => 'R' + v, h: 280, aria: 'Phase per round on one qubit, true against rebuilt drift', refY: [{ y: 0, label: '' }] })}
        <p class="cap"><b>Figure 3.</b> Phase picked up by D${q + 1} in each round of shot ${rcView.shot + 1}, true drift against rebuilt drift. Drift Z errors: true in rounds ${zRounds(K.A)}; rebuilt in rounds ${zRounds(K.B)}. Logical outcome: ${K.A.fail ? 'flipped' : 'intact'} with the true drift, ${K.B.fail ? 'flipped' : 'intact'} with the rebuilt drift. The wide grey band is the true drift; where the blue rebuilt line stays inside it, the two agree. The dashed line is the deliberately wrong drift with half the memory.</p></div>
      <div style="margin-top:8px">${syndromeGrid(K, rc.names)}
        <div class="note" style="margin-top:4px"><span style="display:inline-block;width:10px;height:10px;border-radius:2px;background:var(--s1);margin-right:4px"></span>fired in both
        <span style="display:inline-block;width:10px;height:10px;border-radius:2px;background:var(--coral);margin:0 4px 0 12px"></span>true only
        <span style="display:inline-block;width:10px;height:10px;border-radius:2px;background:var(--amber, #d9a400);margin:0 4px 0 12px"></span>rebuilt only</div>
        <p class="cap"><b>Figure 4.</b> Detection events of every X check in each round of shot ${rcView.shot + 1}. ${tot ? `${agree} of ${tot} events match (${(100 * agree / tot).toFixed(0)}%).` : 'No detection events in this shot.'} A mismatch appears where the rebuilt phase in Figure 3 crosses the error threshold differently.</p></div></div>`;
    return h;
  }

  function sourceText(c) {
    const when = c.savedAt ? new Date(c.savedAt).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
    return c.source === 'default' ? `the site's saved default run${when ? ', ' + when : ''}` : c.source === 'local' ? `your last run in this browser${when ? ', ' + when : ''}` : 'new run, saved in this browser';
  }
  function summaryPanel(E, S, title) {
    const seen = !!(E.fit && E.seen), T = E.T, V = VofP(E.pEst), fLong = Math.sqrt(V) / (2 * Math.PI * T) * 1e6;
    const rsTxt = E.rs.map(r => r + 1).join(', '), pct = (v, d = 2) => fmtPct(v, d);
    const rel = (a, b) => `${a >= b ? '+' : '−'}${Math.abs(a / b - 1) * 100 < 0.5 ? '<1' : (Math.abs(a / b - 1) * 100).toFixed(0)}%`;
    let h = '';
    // ---------- summary ----------
    const row = (q, est, tru, note) => `<tr><td>${q}</td><td class="num">${est}</td><td class="num">${tru}</td><td>${note}</td></tr>`;
    h += `<div class="panel"><h3 class="nz-h">${title || 'Summary'}</h3><p class="nz-sub">d = ${S.d}, ${S.shots.toLocaleString()} shots, steady rounds ${rsTxt}${E.kFrom === 2 ? ', hardware errors on' : ', perfect hardware'}.</p>
      <div class="tw"><table class="simple"><tr><th>Quantity</th><th class="num">From detections</th><th class="num">True value</th><th>Comment</th></tr>
      ${row('Drift error probability per round, \\(p_\\mathrm{drift}\\)', pct(E.pEst), pct(E.pTrue), `${rel(E.pEst, E.pTrue)} relative`)}
      ${row('Correlation time, \\(\\tau_c\\)', seen ? fmtNs(E.fit.tau) : '—', fmtNs(E.tc), seen ? `<span class="ok">resolved</span>, ${rel(E.fit.tau, E.tc)}; range ${fmtNs(E.fit.lo)} to ${fmtNs(E.fit.hi)}` : `<span class="no">not resolved</span> (\\(\\Delta\\chi^2 = ${E.fit ? E.fit.dchi.toFixed(1) : '—'}\\), 9 required)`)}
      ${row('Amplitude, \\(f\\)', seen ? `${E.fEst.toFixed(1)} kHz` : `≥ ${fLong.toFixed(1)} kHz`, `${E.f.toFixed(1)} kHz`, seen ? rel(E.fEst, E.f) : 'lower bound only, since \\(\\tau_c\\) is not resolved')}
      </table></div>
      <p style="margin:10px 0 0"><b>Discussion.</b> ${discussion(E, S, seen, fLong)}</p></div>`;
    return h;
  }
  // ---------------- Results tab: the latest run and the validation study ----------------
  const VALID = {
    acc: [
      { cfg: 'Perfect hardware, 20,000 shots', slug: 'p20', tau: 500, est: 624, sd: 35, res: 4, runs: 5 }, { cfg: 'Perfect hardware, 20,000 shots', slug: 'p20', tau: 1000, est: 1016, sd: 72, res: 5, runs: 5 },
      { cfg: 'Perfect hardware, 20,000 shots', slug: 'p20', tau: 2000, est: 1982, sd: 164, res: 5, runs: 5 }, { cfg: 'Perfect hardware, 20,000 shots', slug: 'p20', tau: 5000, est: 4857, sd: 237, res: 5, runs: 5 },
      { cfg: 'Willow-level errors, 20,000 shots', slug: 'w20', tau: 5000, est: 4661, sd: 239, res: 5, runs: 5 },
      { cfg: 'Willow-level errors, 100,000 shots', slug: 'w100', tau: 2000, est: 1908, sd: 132, res: 3, runs: 3 }, { cfg: 'Willow-level errors, 100,000 shots', slug: 'w100', tau: 5000, est: 4536, sd: 60, res: 3, runs: 3 }],
    res: [['100 ns', '0 of 10', '0 of 10', '—'], ['250 ns', '0 of 5', '0 of 5', '—'], ['500 ns', '4 of 5', '0 of 5', '0 of 3'], ['1 µs', '5 of 5', '0 of 5', '0 of 3'], ['2 µs', '5 of 5', '1 of 5', '3 of 3'], ['5 µs', '5 of 5', '5 of 5', '3 of 3']],
    rt: [['2 µs, perfect', '1.86 µs, 61.5 kHz', '0.35', '< 0.0001', '95.5%', '66.6%', '4.7%'], ['2 µs, perfect', '2.09 µs, 60.3 kHz', '0.06', '< 0.0001', '97.6%', '66.4%', '4.8%'], ['5 µs, perfect', '5.01 µs, 58.6 kHz', '0.40', '< 0.0001', '97.1%', '67.4%', '4.9%'],
      ['5 µs, Willow-level', '5.25 µs, 58.9 kHz', '0.30', '< 0.0001', '97.8%', '79.3%', '7.2%'], ['5 µs, Willow-level', '4.27 µs, 60.6 kHz', '0.49', '< 0.0001', '92.7%', '79.1%', '7.2%'], ['2 µs, Willow-level, 100,000 shots', '1.55 µs, 62.8 kHz', '0.87', '0.06', '90.5%', '77.5%', '7.2%']]
  };
  function validationPanel() {
    const cols = { p20: 'var(--s1)', w20: 'var(--s4)', w100: 'var(--s2)' }, off = { p20: 0.97, w20: 1.0, w100: 1.03 };
    const ser = ['p20', 'w20', 'w100'].map(k => ({ name: VALID.acc.find(r => r.slug === k).cfg, color: cols[k], noLine: true, noLabel: true,
      pts: VALID.acc.filter(r => r.slug === k).map(r => ({ x: r.tau * off[k], y: r.est, lo: r.est - r.sd, hi: r.est + r.sd, tip: `${r.cfg}: true ${fmtNs(r.tau)}, estimated ${fmtNs(r.est)} ± ${fmtNs(r.sd)} (resolved in ${r.res} of ${r.runs} runs)` })) }));
    ser.unshift({ name: 'estimate = true', noLabel: true, color: 'var(--text2)', dash: true, noMarkers: true, pts: [{ x: 400, y: 400 }, { x: 6500, y: 6500 }] });
    const chart = lineChart({ series: ser, logX: true, logY: true, logYExact: true, xMin: 400, xMax: 6500, yMin: 400, yMax: 6500, xTicks: [500, 1000, 2000, 5000], yTicks: [500, 1000, 2000, 5000], xLabel: 'true correlation time τc', yLabel: 'estimated τc', xFmt: v => fmtNs(v), yFmt: v => fmtNs(v), h: 340, aria: 'Estimated against true correlation time' });
    return `<div class="panel nz-body"><h3 class="nz-h">Validation study</h3>
      <p class="nz-sub">Repeated simulations with known drift, to test how well the method recovers it. Distance 3, 8 rounds, 1 µs cycle, drift error probability 3% per round, independent OU drift on every data qubit. December 2026.</p>
      <p><b>Accuracy.</b> Where the correlation time is resolved, the mean estimate lies close to the true value: within 3% from 1 µs up with perfect hardware, and within 10% with Willow-level hardware errors (0.77% readout, 0.33% two-qubit gate, 0.035% single-qubit gate, \\(T_2\\) = 89 µs, hook errors). At 0.5 µs, the edge of resolution, the estimate reads 25% high. The amplitude \\(f\\) is recovered within 1 kHz with perfect hardware and within 2 kHz with Willow-level errors.</p>
      <div style="max-width:780px">${chart}<div class="note" style="margin:2px 0 6px">${[['p20', 'Perfect hardware, 20,000 shots'], ['w20', 'Willow-level errors, 20,000 shots'], ['w100', 'Willow-level errors, 100,000 shots']].map(([k, l]) => `<span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${cols[k]};margin:0 5px 0 14px"></span>${l}`).join('')}<span style="display:inline-block;width:18px;border-top:2px dashed var(--text2);margin:0 5px 3px 14px"></span>estimate = true</div><p class="cap"><b>Figure R1.</b> Mean estimated \\(\\tau_c\\) ± one standard deviation over the runs in which it was resolved, against the true value. Points are offset slightly in \\(x\\) for legibility; settings that were never resolved are not drawn.</p></div>
      <p><b>Resolution limit.</b> The number of runs in which \\(\\tau_c\\) was resolved (\\(\\Delta\\chi^2 \\ge 9\\)) out of the runs made at each setting. At 100 and 250 ns the drift loses its correlation within a fraction of a cycle, so these rows also test for false detections: none occurred in 30 runs.</p>
      <div class="tw t1"><table class="simple"><tr><th>True \\(\\tau_c\\)</th><th class="num">Perfect hardware, 20,000 shots</th><th class="num">Willow-level, 20,000 shots</th><th class="num">Willow-level, 100,000 shots</th></tr>${VALID.res.map(r => `<tr><td>${r[0]}</td><td class="num">${r[1]}</td><td class="num">${r[2]}</td><td class="num">${r[3]}</td></tr>`).join('')}</table></div>
      <p><b>Round trip.</b> Noise rebuilt from the estimates was compared with the original noise in two ways: a \\(\\chi^2\\) test of the correlation of each check with itself across rounds (p &gt; 0.05: no detectable difference), and a replay of 5,000 shots with the same random numbers, counting the share of detection events that match.</p>
      <div class="tw"><table class="simple"><tr><th>True noise</th><th>Estimated \\(\\tau_c\\), \\(f\\)</th><th class="num">p, rebuilt</th><th class="num">p, no-memory control</th><th class="num">Events matched, rebuilt</th><th class="num">\\(\\tau_c\\) halved</th><th class="num">Unrelated noise</th></tr>${VALID.rt.map(r => `<tr>${r.map((c, i) => `<td${i > 1 ? ' class="num"' : ''}>${c}</td>`).join('')}</tr>`).join('')}</table></div>
      <p><b>Discussion.</b> The detection events of a surface code carry enough information to recover both parameters of the drift, provided its correlation survives from one measurement to the next. The resolution limit is set by the cycle time and by readout errors: readout errors rule out the one-round gap, which carries the strongest correlation, and raise the shortest resolvable correlation time from about 1 µs to 2–5 µs, depending on the number of shots. Noise rebuilt from the estimates reproduces the original detection statistics, while a memoryless model with the same error rate does not. With Willow-level errors, hook errors bias the error probability up by 0.1–0.15 percentage points, which makes the rebuilt noise slightly too strong (logical error rate 0.6–1.4 points high). These are simulation results under the model's assumptions: independent, stationary OU drift and Z-type errors only.</p></div>`;
  }
  function latestPanel() {
    if (!cur) return `<div class="panel"><h3 class="nz-h">Latest run</h3><p class="note">Loading the saved run…</p></div>`;
    const E = cur.E, S = cur.S;
    const usable = E && E.ou && E.indep && E.rs.length >= 3 && E.pEst !== null;
    let h = `<div class="panel nz-body"><h3 class="nz-h">Latest run</h3><p class="nz-sub">${esc(cur.label)} · ${S.shots.toLocaleString()} shots · ${sourceText(cur)}${S.seed !== undefined ? ` · seed ${S.seed}` : ''}</p>`;
    if (!usable) return h + `<p>This run does not meet the conditions of the estimator (independent OU drift at constant amplitude for at least three rounds), so there is nothing to report. Use <b>Characterization run</b> in the Noise characterization tab.</p></div>`;
    h += summaryPanel(E, S, 'Estimates against the true values').replace(/^<div class="panel">/, '<div>').replace(/<\/div>$/, '</div>');
    if (E.seen && rc && !rc.running) {
      const R = rc.rebuilt, pc = v => (100 * v).toFixed(1) + '%';
      h += `<p style="margin-top:12px"><b>Reconstruction check.</b> The first ${rc.shots.toLocaleString()} shots ${rc.own ? 'of this run' : ''} were replayed with the rebuilt drift on the same random numbers: ${pc(R.dJ)} of the detection events match (an unrelated run of the true drift matches ${pc(rc.unrelated.dJ)}), the phase per round correlates at ${R.corr.toFixed(4)} with an RMS difference of ${(R.rmsD * 180 / Math.PI).toFixed(1)}°, and ${pc(R.logic)} of shots end with the same logical outcome.</p>`;
    } else if (E.seen) h += `<p class="note" style="margin-top:12px">The reconstruction check is running in the Noise characterization tab; its results appear here when it finishes.</p>`;
    h += `<div class="row" style="margin-top:10px"><button id="nz-goto-full">Open the full analysis</button></div></div>`;
    return h;
  }
  function renderResults() {
    const el = $('tab-summary'); if (!el) return;
    el.innerHTML = style + `<div class="viz"><div class="nz-paper">${latestPanel()}${validationPanel()}</div></div>`;
    typeset(el);
    const g = $('nz-goto-full'); if (g) g.onclick = () => { SLAB.showTab('noise'); window.scrollTo(0, 0); };
  }

  function render() {
    let h = style + `<div class="nz-paper"><div class="panel res-top">
      <h3 class="nz-h">Noise characterization from detection events</h3>
      <p class="nz-sub">The drift model has two parameters: the amplitude \\(f\\) of the frequency shift and its correlation time \\(\\tau_c\\). This tab estimates both from the detection events alone, the only data available in an experiment, and compares the estimates with the values used in the simulation.</p>
      <div class="row" style="margin:0;flex-wrap:wrap">
        <button id="nz-setup" class="primary">Characterization run (20,000 shots)</button><button id="nz-run">Run with the Lab settings (20,000 shots)</button>
        <span class="note" id="nz-msg">${cur ? `Showing: <b>${esc(cur.label)}</b> · ${cur.S.shots.toLocaleString()} shots · ${sourceText(cur)}` : 'Loading the saved run…'}</span></div>
      ${cur ? `<div class="row" style="margin:8px 0 0;flex-wrap:wrap">${cur.source !== 'default' ? '<button id="nz-show-default">Show the default run</button>' : ''}<button id="nz-save-default">Download this run as the site default</button><span class="note">The downloaded file replaces <code>data/noise-default-run.json</code> on the site.</span></div>` : ''}
      <p class="note" style="margin:8px 0 0">A characterization run keeps the amplitude, correlation time and hardware errors set in the Lab tab, and applies independent OU drift to every data qubit for the whole shot without decay. These are the conditions the estimator assumes.</p></div>`;
    if (cur) h += sections(cur.E, cur.S);
    h += '</div>';
    root.innerHTML = `<div class="viz">${h}</div>`;
    typeset(root);
    renderResults();
    wireRecon();
    wireRecord();
    if (window.NZANIM && cur && cur.E && $('nz-anim-host')) NZANIM.attach($('nz-anim-host'), { key: cur, E: cur.E, S: cur.S, inputs: cur.inputs, paramsFor });
    $('nz-run').onclick = () => runLab(20000);
    if ($('nz-show-default')) $('nz-show-default').onclick = () => { loadDefault(); };
    if ($('nz-save-default')) $('nz-save-default').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([serialize(cur)], { type: 'application/json' })); a.download = 'noise-default-run.json'; a.click(); URL.revokeObjectURL(a.href); };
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

    h += summaryPanel(E, S);
    if (!seen) h += whyPanel(E, S);

    // ---------- animated walkthrough ----------
    h += `<div class="panel nz-body"><h3 class="nz-h">Animated walkthrough</h3><p class="nz-sub">From detection events to a rebuilt drift, step by step, ending with the true and rebuilt drift running side by side. Sections 1\u20133 below give the equations and the numbers.</p><div id="nz-anim-host"></div></div>`;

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

    // ---------- section 4: reconstruction check ----------
    if (seen) h += reconSection(E);

    // ---------- section 3: validity ----------
    h += `<div class="panel nz-body"><h3 class="nz-h">4 · Validity and resolution</h3>
      <p>The estimator assumes Ornstein–Uhlenbeck drift that is independent on each data qubit and constant in amplitude, Z-type hardware errors with known rates, and the Gaussian-phase model of Eq. (3). Hook errors also cause correlated check pairs; with hardware errors on, this biases \\(p_\\mathrm{drift}\\) upward by about 0.1 to 0.2 percentage points.</p>
      <p>In validation runs at d = 3 with \\(p_\\mathrm{drift} = 3\\%\\) (three repetitions per setting), the shortest resolvable correlation time was about 1 µs with perfect hardware at 20,000 shots. With Willow-level hardware errors it was about 5 µs at 20,000 shots and about 2 µs at 100,000 shots. When resolved, \\(\\tau_c\\) was within about 10% of the true value and \\(f\\) within about 2 kHz.</p></div>`;
    h += recordPanel(E, S);
    return h;
  }

  // ---------------- saved runs ----------------
  // A run is stored as { version, savedAt, label, inputs, S } (S = the Lab's run statistics, typed arrays as plain arrays).
  // The site ships a default run (data/noise-default-run.json); a visitor's own last run is kept in their browser.
  const LS_KEY = 'surface-lab-noise-last-run-v1', DEFAULT_URL = 'data/noise-default-run.json';
  const labelOf = S => `d=${S.d}, τc ${S.timing ? S.timing.tc : '?'} ns, ${S.timing ? Math.round(S.timing.fMHz * 1000) : '?'} kHz${S.timing && S.timing.type !== 'ou' ? ' steady' : ''}`;
  const serialize = c => JSON.stringify({ version: 1, savedAt: c.savedAt || new Date().toISOString(), label: c.label, inputs: c.inputs, S: c.S }, (k, v) => ArrayBuffer.isView(v) ? Array.from(v) : v);
  function loadRun(obj, source) {
    if (!obj || !obj.S || !obj.inputs) return false;
    if (SLAB.lattice().d !== obj.S.d) SLAB.setInputs(Object.assign(SLAB.getInputs(), { d: obj.S.d }));
    rc = null; rcView = { shot: 0, q: null };
    cur = { inputs: obj.inputs, S: obj.S, label: obj.label || labelOf(obj.S), savedAt: obj.savedAt, source, E: estimate(obj.S, SLAB.lattice()) };
    render(); return true;
  }
  function loadDefault() {
    return fetch(DEFAULT_URL, { cache: 'no-cache' }).then(r => r.ok ? r.json() : null).then(o => loadRun(o, 'default')).catch(() => false);
  }
  function loadInitial() {
    let o = null; try { const t = localStorage.getItem(LS_KEY); if (t) o = JSON.parse(t); } catch (e) { o = null; }
    if (o && loadRun(o, 'local')) return;
    loadDefault().then(ok => { if (!ok && !cur) { const m = $('nz-msg'); if (m) m.textContent = 'No saved run is available. Press a run button above.'; } });
  }
  window.NZRUNS = { loadDefault, serialize: () => cur && serialize(cur) };

  document.addEventListener('slab:stats', e => {
    if (busy) return;
    const d = e.detail;
    rc = null; rcView = { shot: 0, q: null };
    cur = { inputs: SLAB.getInputs(), S: d.S, label: labelOf(d.S), savedAt: new Date().toISOString(), source: 'new', E: estimate(d.S, SLAB.lattice()) };
    try { localStorage.setItem(LS_KEY, serialize(cur)); } catch (err) { /* storage full or unavailable: keep it in memory only */ }
    render();
  });
  const tabBtn = document.getElementById('tabbtn-noise');
  let initDone = false;
  const ensureRun = () => { if (!initDone && !cur && !busy) { initDone = true; loadInitial(); } };
  if (tabBtn) tabBtn.addEventListener('click', ensureRun);
  const resBtn = document.getElementById('tabbtn-summary');
  if (resBtn) resBtn.addEventListener('click', () => { ensureRun(); renderResults(); if (cur && cur.E && cur.E.seen && !rc && !busy) runRecon(); });
  render();
})();

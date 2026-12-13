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
  const fmtNs = v => v >= 1000 ? +(v / 1000).toPrecision(3) + ' µs' : Math.round(v) + ' ns';
  const sci = v => { if (v === null || v === undefined || !isFinite(v)) return '—'; if (v === 0) return '0'; const e = Math.floor(Math.log10(Math.abs(v))), m = v / Math.pow(10, e); return `${m.toFixed(2)}×10<sup>${e}</sup>`; };
  const n4 = v => (+v).toFixed(4);
  const style = `<style>
    #tab-noise .nz-steps { margin: 6px 0 4px; padding-left: 22px; max-width: 980px; }
    #tab-noise .nz-steps li { margin: 0 0 14px; line-height: 1.55; font-size: 14.5px; }
    #tab-noise .nz-steps li b.h { display: block; margin-bottom: 2px; }
    #tab-noise .nz-eq { display: inline-block; font-family: var(--mono, ui-monospace, monospace); font-size: 13.5px; background: var(--neutral); border-radius: 6px; padding: 3px 8px; margin: 4px 0; }
    #tab-noise .nz-num { display: block; margin-top: 4px; font-size: 13.5px; color: var(--text2); }
    #tab-noise table.simple td { white-space: nowrap; }
    #tab-noise .nz-num b { color: var(--text); font-weight: 600; }
  </style>`;

  function render() {
    let h = style + `<div class="panel res-top"><div class="row" style="margin:0;flex-wrap:wrap">
      <button id="nz-setup" class="primary">Set up a characterisation run and run 20,000 shots</button><button id="nz-run">Run 20,000 shots with the Lab settings</button>
      <span class="note" id="nz-msg">${cur ? `Showing: <b>${esc(cur.label)}</b> · ${cur.S.shots.toLocaleString()} shots` : 'No run yet.'}</span></div>
      <p class="note" style="margin:8px 0 0">The drift noise in this model is set by two numbers: its <b>strength f</b> (how hard the qubit frequency is pushed) and its <b>memory τc</b> (how long a push lasts). This tab works out both from the detection events alone, the same data a real experiment has, and shows every step with the numbers from your run. The simulation also knows the true values, so each result is checked against them.</p>
      <p class="note" style="margin:6px 0 0">A characterisation run keeps your strength, memory and hardware errors, and puts the drift on every data qubit, independently, for the whole shot, with no decay. That is the situation the method assumes.</p></div>`;
    if (cur) h += sections(cur.E, cur.S);
    root.innerHTML = `<div class="viz">${h}</div>`;
    $('nz-run').onclick = () => runLab(20000);
    $('nz-setup').onclick = () => { if (busy) return; const o = SLAB.getInputs(); Object.assign(o, { noisy: Array.from({ length: o.d * o.d }, (_, q) => q), type: 'ou', corr: 'indep', tn: 0, dur: 9000, td: 20000, prop: false }); SLAB.setInputs(o); runLab(20000); };
  }
  function runLab(n) {
    if (busy) return;
    $('sl-n').value = n; $('sl-run').click();
    const msg = $('nz-msg'), poll = setInterval(() => { const t = $('sl-stats').innerText; if (/Running/.test(t)) msg.textContent = t.trim(); else clearInterval(poll); }, 300);
  }

  function sections(E, S) {
    if (!E) return '<div class="panel"><p class="note">This run has no detection data for this tab (it came from an older version). Run again.</p></div>';
    const usable = E.ou && E.indep && E.rs.length >= 3 && E.pEst !== null;
    let h = '';
    if (!usable) h += `<div class="panel"><p class="look"><b>Note:</b> the method assumes OU drift, independent on each qubit, at constant strength for at least 3 rounds. ${!E.ou ? 'This run uses steady drift: it has no randomness in time, so there is no memory to measure.' : !E.indep ? 'This run uses common-mode drift, which also links different qubits.' : 'This run has too few rounds with the drift fully on.'} Press <b>Set up a characterisation run</b> above.</p></div>`;
    if (!usable) return h;
    const T = E.T, seen = !!(E.fit && E.seen), P = E.pairs || { n: 0, nr: 0, xi: 0, xj: 0, xij: 0 };
    const V = E.pEst ? VofP(E.pEst) : null, Vt = E.pTrue ? VofP(E.pTrue) : null;
    const fAt = tau => kHz(AofPtau(E.pEst, tau, T));
    const fLong = V !== null ? Math.sqrt(V) / (2 * Math.PI * T) * 1e6 : null;            // τc ≫ T limit, kHz
    const deg = v => (Math.sqrt(v) * 180 / Math.PI).toFixed(1);
    const rsTxt = E.rs.map(r => r + 1).join(', ');

    // ---------- Part 1: strength ----------
    const fChart = (() => {
      if (V === null) return '';
      const pts = []; for (let i = 0; i <= 60; i++) { const tau = 50 * Math.pow(10, i * 3 / 60); pts.push({ x: tau, y: fAt(tau), tip: `If τc = ${fmtNs(tau)}: f = ${fAt(tau).toFixed(1)} kHz` }); }
      const ser = [{ name: 'f that gives the measured error chance', color: 'var(--s1)', noMarkers: true, pts }];
      ser.push({ name: `true: τc ${fmtNs(E.tc)}, f ${E.f.toFixed(0)} kHz`, color: 'var(--text2)', noLine: true, pts: [{ x: E.tc, y: E.f, tip: `True values: τc ${fmtNs(E.tc)}, f ${E.f.toFixed(1)} kHz` }] });
      if (seen) ser.push({ name: `estimate: τc ${fmtNs(E.fit.tau)}, f ${E.fEst.toFixed(0)} kHz`, color: 'var(--s2)', noLine: true, pts: [{ x: E.fit.tau, y: E.fEst, tip: `From detections: τc ${fmtNs(E.fit.tau)}, f ${E.fEst.toFixed(1)} kHz` }] });
      return lineChart({ series: ser, logX: true, logY: true, xMin: 50, xMax: 50000, xLabel: 'drift memory τc', yLabel: 'drift strength f (kHz, log)', xFmt: v => fmtNs(v), h: 280, aria: 'Drift strength needed for the measured error chance, against τc' });
    })();
    h += panel('nz-f', 'Part 1 · How the drift strength f is worked out',
      'a drifting qubit picks up an extra phase every round. A big enough phase turns into a Z error, and a Z error on a qubit makes the checks around it fire. So we go backwards: check firings, then the error chance, then the phase, then the strength.',
      `<ol class="nz-steps">
        <li><b class="h">Use pairs of checks that share one qubit.</b>Two neighbouring X checks share exactly one data qubit. A Z error on that qubit makes <i>both</i> checks fire in the same round; an error anywhere else makes only one of them fire. So when the two checks fire together more often than chance, the extra is caused by the shared qubit.
          <span class="nz-num">This run: <b>${P.n}</b> such pairs (each shared qubit is drifting), over the steady rounds ${rsTxt || '—'}, ${S.shots.toLocaleString()} shots.</span></li>
        <li><b class="h">Count how often they fire, alone and together.</b>For each pair, x<sub>i</sub> and x<sub>j</sub> are how often each check fires, and x<sub>ij</sub> how often both fire in the same round. If nothing linked them, x<sub>ij</sub> would equal x<sub>i</sub>·x<sub>j</sub>. The excess gives the chance p that the shared qubit flipped:<br>
          <span class="nz-eq">p = ½ − ½ √( 1 − 4 (x<sub>ij</sub> − x<sub>i</sub>x<sub>j</sub>) / (1 − 2x<sub>i</sub> − 2x<sub>j</sub> + 4x<sub>ij</sub>) )</span>
          <span class="nz-num">This run (average over pairs and rounds): x<sub>i</sub> = <b>${fmtPct(P.xi, 2)}</b>, x<sub>j</sub> = <b>${fmtPct(P.xj, 2)}</b>, x<sub>ij</sub> = <b>${fmtPct(P.xij, 3)}</b> against x<sub>i</sub>·x<sub>j</sub> = ${fmtPct(P.xi * P.xj, 3)} by chance. That gives p = <b>${E.pTot !== null ? fmtPct(E.pTot, 2) : '—'}</b> per round.</span></li>
        <li><b class="h">Take away the hardware errors.</b>Gate and idle errors also put Z errors on that qubit, with a chance p<sub>hw</sub> that is known from a calibration run with no drift. Two flips cancel, so the drift part is:<br>
          <span class="nz-eq">p<sub>drift</sub> = (p − p<sub>hw</sub>) / (1 − 2p<sub>hw</sub>)</span>
          <span class="nz-num">This run: p<sub>hw</sub> = <b>${fmtPct(E.pHw, 2)}</b>, so p<sub>drift</sub> = <b>${E.pEst !== null ? fmtPct(E.pEst, 2) : '—'}</b> per qubit per round. The simulation's hidden truth is ${fmtPct(E.pTrue, 2)}.</span></li>
        <li><b class="h">Turn the error chance into a phase.</b>A phase θ gives a Z error with chance sin²(θ/2). The drift phase in one round is random (Gaussian) with spread V, and averaging over it gives:<br>
          <span class="nz-eq">p = (1 − e<sup>−V/2</sup>) / 2 &nbsp;⇒&nbsp; V = −2 ln(1 − 2p)</span>
          <span class="nz-num">This run: V = <b>${V !== null ? V.toFixed(4) : '—'}</b> rad², so the typical phase picked up in one round is √V = <b>${V !== null ? Math.sqrt(V).toFixed(3) : '—'} rad</b> (about ${V !== null ? deg(V) : '—'}°). From the hidden truth: ${Vt !== null ? Math.sqrt(Vt).toFixed(3) : '—'} rad.</span></li>
        <li><b class="h">Turn the phase into the strength f.</b>The phase is the frequency push added up over one round of length T = ${fmtNs(T)}. For OU drift with strength f (A = 2πf) and memory τc:<br>
          <span class="nz-eq">V = A² · 2τc² ( T/τc − 1 + e<sup>−T/τc</sup> )</span><br>
          If the memory is long (τc ≫ T) the push stays the same through the round, V ≈ (2πf·T)², and f ≈ √V / (2πT). If it is short, the push changes sign within a round, the phases partly cancel, and a bigger f is needed for the same phase. So <b>f also needs τc</b>, which comes from Part 2.
          <span class="nz-num">This run: with long memory f would be <b>${fLong !== null ? fLong.toFixed(1) : '—'} kHz</b>; ${seen ? `with the τc found in Part 2 (${fmtNs(E.fit.tau)}), <b>f = ${E.fEst.toFixed(1)} kHz</b> (true ${E.f.toFixed(1)} kHz).` : `τc could not be found in Part 2, so f is only known to be <b>at least ${fLong !== null ? fLong.toFixed(1) : '—'} kHz</b>, and larger if the memory is short (true ${E.f.toFixed(1)} kHz).`}</span></li>
      </ol>` +
      (fChart ? `<p class="look" style="margin-top:6px"><b>The chart:</b> every τc on the curve gives exactly the error chance measured in step 3. Moving along it trades memory for strength. Part 2 decides where on the curve the real noise sits.</p>${fChart}` : ''));

    // ---------- Part 2: memory ----------
    const ks = E.ks || [], rows = ks.map(k => {
      const m = E.covD[k], se = E.seD[k], pf = seen && E.predD ? E.predD(E.fit.tau, k) : null, pt = E.predD ? E.predD(E.tc, k) : null;
      return `<tr><td>${k}</td><td>${sci(m)} ± ${sci(se)}</td><td>${(m / se).toFixed(1)}</td><td>${pf !== null ? sci(pf) : '—'}</td><td>${pt !== null ? sci(pt) : '—'}</td></tr>`;
    }).join('');
    let chiChart = '';
    if (E.fit && E.fit.curve) {
      const c = E.fit.curve, cap = Math.max(E.fit.chi0 * 1.6, E.fit.chi + 25);
      const pts = c.filter((r, i) => i % 2 === 0 || r.tau === E.fit.tau).map(r => ({ x: r.tau, y: r.chi <= cap ? r.chi : null, tip: `τc = ${fmtNs(r.tau)}: χ² = ${r.chi.toFixed(1)}` }));
      const ser = [{ name: 'fit score χ² (lower is better)', color: 'var(--s1)', noMarkers: true, pts }];
      ser.push({ name: seen ? `best: ${fmtNs(E.fit.tau)}` : `lowest: ${fmtNs(E.fit.tau)} (not significant)`, color: 'var(--s2)', noLine: true, pts: [{ x: E.fit.tau, y: E.fit.chi, tip: `Lowest χ² = ${E.fit.chi.toFixed(1)} at τc = ${fmtNs(E.fit.tau)}` }] });
      chiChart = lineChart({ series: ser, refY: [{ y: E.fit.chi0, label: `no memory: ${E.fit.chi0.toFixed(1)}` }], logX: true, xMin: 10, xMax: 100000, yMin: 0, yMax: cap, xLabel: 'trial τc', yLabel: 'χ²', xFmt: v => fmtNs(v), h: 280, right: 170, aria: 'Fit score against trial τc' });
    }
    h += panel('nz-tau', 'Part 2 · How the drift memory τc is worked out',
      'if the drift remembers, a qubit that got an error in one round is more likely to get one again a few rounds later, so the checks around it fire again too. We measure that link for each gap of k rounds, and find the τc whose predicted links match it.',
      `<ol class="nz-steps">
        <li><b class="h">Measure the link between rounds.</b>For each X check, compare round r with round r + k: how often it fires in both, minus what chance alone would give.<br>
          <span class="nz-eq">L<sub>k</sub> = P(fires in r and in r+k) − P(fires in r) · P(fires in r+k)</span><br>
          This is averaged over all X checks and all steady rounds. With no memory, L<sub>k</sub> = 0.
          ${E.kFrom === 2 ? `<span class="nz-num">Gap k = 1 is <b>left out</b> in this run: a wrong readout makes a check fire in two rounds in a row, which would look like memory. Gaps ${ks.join(', ')} are used.</span>` : `<span class="nz-num">This run has no readout errors, so gaps ${ks.join(', ')} are used.</span>`}</li>
        <li><b class="h">Predict the link for a trial τc.</b>For a trial τc, Part 1 step 5 gives the f that matches the measured error chance. With those, the drift phases k rounds apart are linked by<br>
          <span class="nz-eq">C<sub>k</sub> = A² τc² (1 − e<sup>−T/τc</sup>)² e<sup>−(k−1)T/τc</sup></span><br>
          and the Z errors on one qubit by ¼ e<sup>−V</sup>(cosh C<sub>k</sub> − 1). This falls like e<sup>−2kT/τc</sup>: errors forget twice as fast as the drift, because the error chance depends on the square of the phase. Adding up the qubits of each check (and the readout errors) turns this into a predicted L<sub>k</sub>.</li>
        <li><b class="h">Score every trial τc.</b>We try 401 values of τc from 10 ns to 100 µs, and score each by how far its predictions are from the measured links, in units of their statistical error:<br>
          <span class="nz-eq">χ² = Σ<sub>k</sub> ( (L<sub>k</sub> measured − L<sub>k</sub> predicted) / error<sub>k</sub> )²</span><br>
          The τc with the lowest χ² is the estimate. The values within 1 of the lowest χ² give its range.
          <span class="nz-num">${E.fit ? `This run: lowest χ² = <b>${E.fit.chi.toFixed(1)}</b> at τc = <b>${fmtNs(E.fit.tau)}</b> (range ${fmtNs(E.fit.lo)} to ${fmtNs(E.fit.hi)}).` : 'This run: no fit (not enough usable rounds).'}</span></li>
        <li><b class="h">Check that the memory is real.</b>"No memory" predicts L<sub>k</sub> = 0 for every gap. The memory counts as found only if the best τc beats it by Δχ² ≥ 9 (about three standard deviations) and is not stuck at the end of the range tried.
          <span class="nz-num">${E.fit ? `This run: χ² with no memory = ${E.fit.chi0.toFixed(1)}, so Δχ² = <b>${E.fit.dchi.toFixed(1)}</b>. ${seen ? `<b>The memory is found.</b>` : `<b>Not enough:</b> the links are too small next to their statistical error, so τc is not resolved.`}` : ''}</span></li>
      </ol>
      <div class="two res-two"><div>${chiChart}<p class="note">The dip is where the predicted links match the measured ones. A flat curve that joins the "no memory" line on the left means short memory cannot be told apart from none.</p></div>
      <div class="tw"><table class="simple"><tr><th>gap k</th><th>measured L<sub>k</sub></th><th>measured / error</th><th>predicted at the estimate</th><th>predicted at the true τc</th></tr>${rows}</table>
      <p class="note">"measured / error" says how many standard errors a link is above zero. Links below about 2 are lost in the statistical noise.</p></div></div>`);

    // ---------- Part 3: what the run tells you ----------
    const tile = (lab, val, sub) => `<div class="stat"><span>${lab}</span><b>${val}</b>${sub ? `<span>${sub}</span>` : ''}</div>`;
    const tiles = [
      tile('Drift error chance per round', E.pEst !== null ? fmtPct(E.pEst, 2) : '—', `true ${fmtPct(E.pTrue, 2)}`),
      tile('Drift memory τc', seen ? fmtNs(E.fit.tau) : 'not resolved', `true ${fmtNs(E.tc)}${seen ? ` · range ${fmtNs(E.fit.lo)} to ${fmtNs(E.fit.hi)}` : ''}`),
      tile('Drift strength f', seen ? `${E.fEst.toFixed(0)} kHz` : fLong !== null ? `≥ ${fLong.toFixed(0)} kHz` : '—', `true ${E.f.toFixed(0)} kHz`)];
    const why = seen
      ? `Both numbers that define the noise came back from the detections alone. τc is within ${Math.abs(E.fit.tau / E.tc - 1) * 100 < 1 ? '1' : (Math.abs(E.fit.tau / E.tc - 1) * 100).toFixed(0)}% of the true value and f within ${Math.abs(E.fEst - E.f).toFixed(1)} kHz. With these two numbers you can rebuild noise with the same statistics. Repeat runs of 20,000 shots spread by about ±10% in τc.`
      : `The error chance came back, but the memory did not. The links between rounds are below the statistical noise (Δχ² = ${E.fit ? E.fit.dchi.toFixed(1) : '—'}, 9 needed). ${E.kFrom === 2 ? 'Readout errors make this harder: gap 1, the strongest link, cannot be used.' : ''} To see shorter memory, run more shots.`;
    h += panel('nz-sum', 'Part 3 · What this run tells you', 'the estimates next to the true values.',
      `<div class="stats">${tiles.join('')}</div><p class="look" style="margin-top:10px">${why}</p>
       <p class="note">From our own tests at d = 3 with a 3% drift error chance per round, the shortest memory that can be found is about 1 µs with perfect hardware (20,000 shots). With Willow-level hardware errors it is about 5 µs at 20,000 shots, or about 2 µs at 100,000 shots.</p>`);
    return h;
  }

  document.addEventListener('slab:stats', e => {
    if (busy) return;
    const d = e.detail;
    cur = { S: d.S, label: `d=${d.S.d}, τc ${d.S.timing ? d.S.timing.tc : '?'} ns, ${d.S.timing ? Math.round(d.S.timing.fMHz * 1000) : '?'} kHz${d.S.timing && d.S.timing.type !== 'ou' ? ' steady' : ''}`, E: estimate(d.S, SLAB.lattice()) };
    render();
  });
  const tabBtn = document.getElementById('tabbtn-noise');
  if (tabBtn) tabBtn.addEventListener('click', () => { if (!cur && !busy && !/Running/.test($('sl-stats').innerText)) { $('nz-setup').click(); $('nz-msg').textContent = 'No run yet, so running a characterisation run of 20,000 shots…'; } });
  render();
})();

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
  const { lineChart, barChart, panel, fmtPct, esc, download } = window.RESCHART;
  let cur = null, busy = false, stopFlag = false, check = null;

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
    return { tau: best.tau, lo: Math.min(...ok.map(r => r.tau)), hi: Math.max(...ok.map(r => r.tau)), chi: best.chi, dchi: chi0 - best.chi, scale: best.s, atEdge: best.tau === grid[0] || best.tau === grid[grid.length - 1] };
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
  function render() {
    let h = `<div class="panel res-top"><div class="row" style="margin:0;flex-wrap:wrap">
      <button id="nz-setup" class="primary">Set up a characterisation run and run 20,000 shots</button><button id="nz-run">Run 20,000 shots with the Lab settings</button>
      <span class="note" id="nz-msg">${cur ? `Showing: <b>${esc(cur.label)}</b> · ${cur.S.shots.toLocaleString()} shots` : 'No run yet.'}</span></div>
      <p class="note" style="margin:8px 0 0">A characterisation run keeps your drift strength, memory and hardware errors, puts the drift on every data qubit, independently, for the whole shot, with no decay, so every round looks the same. That is the situation the estimate assumes.</p></div>`;
    if (cur) h += sections(cur.E, cur.S);
    h += methodSection();
    root.innerHTML = `<div class="viz">${h}</div>`;
    $('nz-run').onclick = () => runLab(20000);
    $('nz-setup').onclick = () => { if (busy) return; const o = SLAB.getInputs(); Object.assign(o, { noisy: Array.from({ length: o.d * o.d }, (_, q) => q), type: 'ou', corr: 'indep', tn: 0, dur: 9000, td: 20000, prop: false }); SLAB.setInputs(o); runLab(20000); };
    $('nz-mrun').onclick = runCheck; $('nz-mstop').onclick = () => { stopFlag = true; SLAB.stopRun(); };
    $('nz-mrun').disabled = busy; $('nz-mstop').disabled = !busy;
    if (check) drawCheck();
  }
  function runLab(n) {
    if (busy) return;
    $('sl-n').value = n; $('sl-run').click();
    const msg = $('nz-msg'), poll = setInterval(() => { const t = $('sl-stats').innerText; if (/Running/.test(t)) msg.textContent = t.trim(); else clearInterval(poll); }, 300);
  }

  function sections(E, S) {
    if (!E) return '<div class="panel"><p class="note">This run has no memory data (it came from an older version). Run again.</p></div>';
    const tiles = [];
    const t = (lab, val, sub) => `<div class="stat"><span>${lab}</span><b>${val}</b>${sub ? `<span>${sub}</span>` : ''}</div>`;
    const usable = E.ou && E.indep && E.rs.length >= 3;
    if (E.fit && usable) {
      tiles.push(t('Drift memory τc', E.seen ? `${fmtNs(E.fit.tau)}` : 'not resolved', `true ${fmtNs(E.tc)}${E.seen ? ` · approx. range ${fmtNs(E.fit.lo)} to ${fmtNs(E.fit.hi)}` : ` · ${E.kFrom === 2 ? 'with Willow-level readout errors, our checks needed τc of about 5 µs at 20,000 shots, or about 2 µs at 100,000 shots; not seen' : 'too short or too weak to see (with perfect hardware our checks needed τc of about 1 µs)'} with ${S.shots.toLocaleString()} shots`}`));
      tiles.push(t('Drift strength f', E.seen ? `${E.fEst.toFixed(0)} kHz` : '—', `true ${E.f.toFixed(0)} kHz`));
    }
    tiles.push(t('Drift error chance per qubit per round', E.pEst !== null ? fmtPct(E.pEst) : '—', `true ${fmtPct(E.pTrue)}${E.pHw ? ` · hardware part removed: ${fmtPct(E.pHw)}` : ''}`));
    const dl = E.delay, dn = dl.reduce((a, b) => a + b, 0);
    tiles.push(t('Seen in the same round', dn ? fmtPct(dl[0] / dn, 1) : '—', `${dn.toLocaleString()} drift errors`));
    let h = `<div class="stats">${tiles.join('')}</div>`;
    if (!usable) h += `<div class="panel"><p class="look"><b>Note:</b> the estimate assumes OU drift, independent on each qubit, at constant strength for at least 3 rounds. ${!E.ou ? 'This run uses steady drift: its errors have no randomness in time, so there is no memory to measure.' : !E.indep ? 'This run uses common-mode drift, which also links different qubits.' : 'This run has too few rounds with the drift fully on.'} Press <b>Set up a characterisation run</b> above.</p></div>`;
    // 1. when the errors hit, and what the checks see
    const nx = (S.d * S.d - 1) / 2, det = Array.from({ length: NR }, (_, r) => { let s = 0; for (let i = 0; i < nx; i++) s += S.detRC[r * nx + i]; return s / (S.shots * nx); });
    h += panel('nz-when', '1 · When the drift errors hit',
      'the hidden truth (blue): how often a drifting qubit gets a Z error in each round. Orange: what the code sees, how often a check fires. Round 1 is shorter (the qubits are first sampled partway into it), so it gets fewer errors. In a characterisation run every later round should look the same.',
      lineChart({ series: [
        { name: 'drift errors (hidden)', color: 'var(--s1)', pts: E.whenHit.map((y, r) => ({ x: r + 1, y, tip: `Round ${r + 1}: ${fmtPct(y)} of drifting qubits got a drift Z error` })) },
        { name: 'checks firing (seen)', color: 'var(--s2)', pts: det.map((y, r) => ({ x: r + 1, y, tip: `Round ${r + 1}: a check fired in ${fmtPct(y)} of shots` })) }],
        xMin: 0.5, xMax: NR + 0.5, xTicks: [1, 2, 3, 4, 5, 6, 7, 8], xLabel: 'round', yLabel: 'chance per round', pctY: true, h: 260 }));
    // 2. delay
    const dRows = [['same round', 0], ['1 round later', 1], ['2 rounds later', 2], ['3 or more rounds later', 3], ['not seen in 8 rounds', 4]].map(([lab, i]) => ({ label: lab, value: dn ? dl[i] / dn : 0, color: i === 0 ? 'var(--s3)' : i === 4 ? 'var(--s2)' : 'var(--s4)', text: dn ? fmtPct(dl[i] / dn, 1) : '—', tip: `${dl[i].toLocaleString()} of ${dn.toLocaleString()} drift errors` }));
    h += panel('nz-delay', '2 · How quickly the code sees them',
      'for every hidden drift error: how many rounds until one of the X checks on that qubit fires. Most are seen in the same round. They are seen later when a wrong readout hides the change, or never when a second error on a neighbouring qubit (or the same one, next round) cancels it first.',
      barChart({ rows: dRows, pct: true, max: 1, left: 180 }));
    // 3. memory
    const FLOOR = 1e-3, clip = v => v !== null && v >= FLOOR ? v : null;
    // points that are not at least 2 standard errors above zero are noise: leave them out
    const norm = (obj, k0, se) => { const v0 = obj[k0]; return v0 > 0 ? k => obj[k] > 0 && (!se || !se[k] || obj[k] > 2 * se[k]) ? clip(obj[k] / v0) : null : () => null; };
    const k0 = E.kFrom === 1 ? 1 : 2, ser = [];
    if (Object.keys(E.covT).length) { const n = norm(E.covT, k0, E.seT); ser.push({ name: 'errors on one qubit (hidden)', color: 'var(--s1)', pts: Object.keys(E.covT).map(Number).map(k => ({ x: k, y: n(k), tip: `Same qubit, ${k} round${k > 1 ? 's' : ''} apart: covariance ${E.covT[k].toExponential(2)}` })) }); }
    if (E.ou) { const n = norm(E.covTheory, k0); ser.push({ name: `OU theory, true τc ${fmtNs(E.tc)}`, color: 'var(--text2)', dash: true, noMarkers: true, pts: Object.keys(E.covTheory).map(Number).map(k => ({ x: k, y: n(k) })) }); }
    { const n = norm(E.covD, k0, E.seD); ser.push({ name: 'one check (seen)', color: 'var(--s2)', pts: E.ks.map(k => ({ x: k, y: n(k), tip: `Same check, ${k} rounds apart: covariance ${E.covD[k].toExponential(2)} ± ${E.seD[k].toExponential(1)}` })) }); }
    if (E.fit && E.seen && E.predD) { const g = k => E.predD(E.fit.tau, k); ser.push({ name: `fit from detections, τc ${fmtNs(E.fit.tau)}`, color: 'var(--s3)', dash: true, noMarkers: true, pts: [1, 2, 3, 4, 5, 6, 7].map(k => ({ x: k, y: clip(g(k) / g(k0)) })) }); }
    h += panel('nz-mem', '3 · How long the memory lasts',
      `how much an error (or a detection) k rounds later is linked to one now, relative to ${k0} round${k0 > 1 ? 's' : ''} apart. A slow fall means long memory. Theory: the errors forget about twice as fast as the drift itself (their link falls like e<sup>−2t/τc</sup> for weak drift), because the error chance depends on the square of the phase.${E.kFrom === 2 ? ' One round apart is left out for the checks: wrong readouts make a check fire in two rounds in a row.' : ''}`,
      lineChart({ series: ser, logY: true, xMin: 0.5, xMax: NR - 0.5, xTicks: [1, 2, 3, 4, 5, 6, 7], xLabel: 'rounds apart', yLabel: 'relative link (log)', yMin: FLOOR, h: 300 }) +
      `<p class="note">Points less than two standard errors above zero are left out, and the plot stops at a thousandth of the reference link.</p>` +
      `<p class="note">${E.seen ? `The checks show memory beyond one round: fitted τc = ${fmtNs(E.fit.tau)} (fit range ${fmtNs(E.fit.lo)} to ${fmtNs(E.fit.hi)}; in our checks, repeat runs of 20,000 shots spread by about ±10%, a bit more than this range); the hidden errors alone give ${E.fitT ? fmtNs(E.fitT.tau) : '—'}; true ${fmtNs(E.tc)}.` : `The links ${E.kFrom === 2 ? '2 or more rounds' : '1 or more rounds'} apart do not stand out from the noise (a memory model beats "no memory" by Δχ² = ${E.fit ? E.fit.dchi.toFixed(1) : '—'}, below the 9 needed), so the memory is too short or too weak to measure with ${S.shots.toLocaleString()} shots.`}</p>`);
    // 4. streaks
    const st = E.streak, sn = st.reduce((a, b) => a + b, 0);
    h += panel('nz-streak', '4 · Streaks on one qubit',
      'runs of rounds in a row in which the same qubit got a drift error. Two in a row cancel each other on that qubit (Z twice is no error), and the code sees them as a short-lived change.',
      barChart({ rows: st.slice(1).map((c, i) => ({ label: `${i + 1} round${i ? 's' : ''} in a row`, value: sn ? c / sn : 0, color: 'var(--s1)', text: sn ? fmtPct(c / sn, 2) : '—', tip: `${c.toLocaleString()} runs` })).filter((r, i) => i < 4 || st[i + 1]), pct: true, left: 160 }));
    return h;
  }
  // ---------------- check the method over a range of τc ----------------
  function methodSection() {
    return panel('nz-check', '5 · Does the method work? Estimated against true τc',
      'each point is a separate characterisation run with a different true drift memory; the strength is set so every run has the same error chance per round. Points on the diagonal mean the detections alone recover the true memory.',
      `<div class="row" style="margin-top:0;gap:8px;flex-wrap:wrap"><label for="nz-mv">True τc values (ns)</label><input class="txt" id="nz-mv" value="250, 500, 1000, 2000, 5000" style="width:220px">
        <label for="nz-mp">Error chance per round</label><input type="number" id="nz-mp" value="3" min="0.5" max="15" step="0.5" style="width:70px"> %
        <label for="nz-mn">Shots per run</label><input type="number" id="nz-mn" value="20000" min="2000" max="20000" step="1000">
        <button id="nz-mrun" class="primary">Run the check</button><button id="nz-mstop" disabled>Stop</button></div>
       <p class="note" id="nz-mmsg">Uses d and the hardware errors from the Lab tab; the drift goes on every data qubit for the whole shot. Your Lab settings are put back afterwards.</p><div id="nz-mbox"></div>`);
  }
  function runOnce(inp, n, onProg) {
    return new Promise(resolve => {
      SLAB.setInputs(inp);
      let lastT = Date.now(), finished = false;
      const watch = setInterval(() => { if (finished) return clearInterval(watch); if (stopFlag || Date.now() - lastT > 8000) { finished = true; clearInterval(watch); SLAB.stopRun(); resolve(null); } }, 500);
      SLAB.computeStats(n, false, done => { lastT = Date.now(); onProg && onProg(done); }, sum => { finished = true; clearInterval(watch); resolve(sum); });
    });
  }
  async function runCheck() {
    if (busy) return;
    const taus = $('nz-mv').value.split(/[,\s]+/).map(Number).filter(v => v > 0), pt = Math.min(0.15, Math.max(0.005, +$('nz-mp').value / 100)), n = Math.max(2000, Math.min(20000, Math.round(+$('nz-mn').value)));
    const orig = SLAB.getInputs(); busy = true; stopFlag = false; render(); check = { pt, pts: [] };
    const fEl = $('sl-f'); const step0 = fEl.step, max0 = fEl.max; fEl.step = 'any'; fEl.max = 50;
    for (let i = 0; i < taus.length && !stopFlag; i++) {
      const tau = taus[i], T = Math.max(orig.T, orig.reset + 2 * orig.h + 4 * orig.cnot + orig.ro), fMHz = AofPtau(pt, tau, T) / (2 * Math.PI) * 1e3;
      const inp = Object.assign(JSON.parse(JSON.stringify(orig)), { noisy: Array.from({ length: orig.d * orig.d }, (_, q) => q), type: 'ou', corr: 'indep', tc: tau, f_MHz: fMHz, tn: 0, dur: 9000, td: 20000, prop: false });
      const S = await runOnce(inp, n, done => { $('nz-mmsg').textContent = `Run ${i + 1} of ${taus.length} (τc = ${tau} ns, f = ${(fMHz * 1000).toFixed(0)} kHz): ${done.toLocaleString()} / ${n.toLocaleString()} shots…`; });
      if (!S) break;
      const E = estimate(S, SLAB.lattice());
      check.pts.push({ tau, f: fMHz * 1000, E }); drawCheck();
    }
    fEl.step = step0; fEl.max = max0;
    SLAB.setInputs(orig); busy = false;
    $('nz-mrun').disabled = false; $('nz-mstop').disabled = true;
    $('nz-mmsg').textContent = stopFlag ? 'Stopped.' : `Done. Your Lab settings are back as they were.`;
  }
  function drawCheck() {
    const box = $('nz-mbox'); if (!box || !check || !check.pts.length) return;
    const P = check.pts.filter(p => p.E && p.E.fit);
    const est = P.map(p => ({ x: p.tau, y: p.E.seen ? p.E.fit.tau : null, lo: p.E.fit.lo, hi: p.E.fit.hi, tip: `true τc ${fmtNs(p.tau)}: estimated ${p.E.seen ? fmtNs(p.E.fit.tau) + ` (${fmtNs(p.E.fit.lo)} to ${fmtNs(p.E.fit.hi)})` : 'not visible'}` }));
    const lo = Math.min(...P.map(p => p.tau)) / 2, hi = Math.max(...P.map(p => p.tau)) * 2;
    const chart = lineChart({ series: [{ name: 'perfect estimate', color: 'var(--text2)', dash: true, noMarkers: true, pts: [{ x: lo, y: lo }, { x: hi, y: hi }] }, { name: 'from detections', color: 'var(--s2)', noLine: true, pts: est }],
      logX: true, logY: true, xMin: lo, xMax: hi, yMin: lo, yMax: hi, xLabel: 'true τc (ns)', yLabel: 'estimated τc (ns)', xFmt: v => fmtNs(v) });
    box.innerHTML = `<div class="two res-two"><div>${chart}</div><div class="tw"><table class="simple"><tr><th>true τc</th><th>f</th><th>estimated τc</th><th>estimated f</th><th>error chance (true / estimated)</th></tr>${check.pts.map(p => { const E = p.E; return `<tr><td>${fmtNs(p.tau)}</td><td>${p.f.toFixed(0)} kHz</td><td>${E && E.fit && E.seen ? `${fmtNs(E.fit.tau)}<br><span class="note">${fmtNs(E.fit.lo)} to ${fmtNs(E.fit.hi)}</span>` : 'not visible'}</td><td>${E && E.fit && E.seen ? E.fEst.toFixed(0) + ' kHz' : '—'}</td><td>${E ? `${fmtPct(E.pTrue)} / ${fmtPct(E.pEst)}` : '—'}</td></tr>`; }).join('')}</table></div></div>
      <div class="row"><button id="nz-csv">Download (CSV)</button></div>`;
    $('nz-csv').onclick = () => download('noise_from_detections_check.csv', ['true_tau_c_ns,f_kHz,est_tau_c_ns,est_low_ns,est_high_ns,memory_visible,est_f_kHz,p_true,p_est', ...check.pts.map(p => { const E = p.E; return [p.tau, p.f.toFixed(1), E && E.fit ? E.fit.tau.toFixed(0) : '', E && E.fit ? E.fit.lo.toFixed(0) : '', E && E.fit ? E.fit.hi.toFixed(0) : '', E ? E.seen : '', E && E.fEst ? E.fEst.toFixed(1) : '', E ? E.pTrue : '', E ? E.pEst : ''].join(','); })].join('\n'));
  }

  document.addEventListener('slab:stats', e => {
    if (busy) return;
    const d = e.detail;
    cur = { S: d.S, label: `d=${d.S.d}, τc ${d.S.timing ? d.S.timing.tc : '?'} ns, ${d.S.timing ? Math.round(d.S.timing.fMHz * 1000) : '?'} kHz${d.S.timing && d.S.timing.type !== 'ou' ? ' steady' : ''}`, E: estimate(d.S, SLAB.lattice()) };
    render();
  });
  const tabBtn = document.getElementById('tabbtn-noise');
  if (tabBtn) tabBtn.addEventListener('click', () => { if (!cur && !busy && !/Running/.test($('sl-stats').innerText)) { runLab(20000); $('nz-msg').textContent = 'No run yet, so running 20,000 shots with the Lab settings…'; } });
  render();
})();

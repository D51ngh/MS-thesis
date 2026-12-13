// Results tab of surface-lab.html: figures for the latest run, a parameter sweep, an error budget and a run history.
// It listens for "slab:stats" (sent after every Run in the Lab tab) and uses
// window.SLAB (surface-lab.js) to run sweeps and budgets with the same simulation.
// Figure types follow how surface-code experiments report results: logical error against rounds with a fitted
// error per round, detection probability per round, detector correlations p_ij, an error budget, and the
// suppression factor Λ = ε3 / ε5 between distances.
(() => {
  const $ = SIM.$, NR = 8;
  const root = $('tab-results');
  if (!root) return;
  let cur = null;                 // the run on screen: { S, inputs, from, label, time, id }
  const history = [];             // every run seen this session
  let busy = false, stopFlag = false;

  // ---------------- numbers ----------------
  const fmtPct = (x, dp) => (x === null || !isFinite(x)) ? '—' : (100 * x).toFixed(dp === undefined ? (x < 0.001 ? 3 : 2) : dp) + '%';
  const se = (k, n) => n ? Math.sqrt(Math.max(k, 1) * (1 - k / n)) / n : 0;
  // Error per round from the logical error after n rounds: P_L(n) = (1 − (1 − 2ε)^n) / 2.
  function epsOf(k, n, rounds = NR) {
    if (!n) return { e: null, lo: null, hi: null };
    const P = k / n, s = se(k, n);
    const f = x => x >= 0.5 ? null : (1 - Math.pow(1 - 2 * x, 1 / rounds)) / 2;
    return { e: f(P), lo: f(Math.max(0, P - s)), hi: f(Math.min(0.4999, P + s)), P, s };
  }
  const xOf = (S, k) => S.detRC ? S.detRC[k] / S.shots : null;
  // Detector correlation p_ij (the standard formula used for surface-code detection events).
  function pij(xi, xj, xij) {
    const den = 1 - 2 * xi - 2 * xj + 4 * xij;
    if (den <= 0) return 0;
    const v = 1 - 4 * (xij - xi * xj) / den;
    return v >= 1 ? 0 : 0.5 - 0.5 * Math.sqrt(Math.max(0, v));
  }
  function describe(inp) {
    if (!inp) return 'run';
    const n = inp.noisy.length, all = n === inp.d * inp.d;
    const drift = n ? `${Math.round(inp.f_MHz * 1000)} kHz ${inp.type === 'ou' ? `OU τc ${inp.tc} ns${inp.corr === 'common' ? ' correlated' : ''}` : 'steady'} on ${all ? 'all' : n} qubit${n > 1 ? 's' : ''}` : 'no drift';
    const hw = inp.pm || inp.p2 || inp.p1 || inp.T2_us ? (Math.abs(inp.pm - 0.0077) < 1e-9 && Math.abs(inp.p2 - 0.0033) < 1e-9 && inp.T2_us === 89 && inp.hook ? 'Willow hw' : 'custom hw') : 'perfect hw';
    return `d=${inp.d}, ${drift}, ${hw}, T ${inp.T} ns`;
  }

  // ---------------- chart helpers (plain SVG) ----------------
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  const T = (x, y, s, o = {}) => `<text x="${x}" y="${y}" font-size="${o.s || 12}" text-anchor="${o.a || 'middle'}" fill="${o.c || 'var(--text2)'}" font-weight="${o.w || 400}"${o.rot ? ` transform="rotate(${o.rot} ${x} ${y})"` : ''}>${s}</text>`;
  function ticks(lo, hi, n = 5) {
    const span = hi - lo || 1, step0 = span / n, mag = Math.pow(10, Math.floor(Math.log10(step0)));
    const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= step0) || mag * 10;
    const out = []; for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-12; v += step) out.push(+v.toPrecision(12));
    return out;
  }
  function logTicks(lo, hi) { const out = []; for (let e = Math.floor(Math.log10(lo)); e <= Math.ceil(Math.log10(hi)); e++) out.push(Math.pow(10, e)); return out.filter(v => v >= lo * 0.999 && v <= hi * 1.001); }
  const sup = e => String(e).replace('-', '−');
  const fmtTick = (v, pct) => pct ? (v * 100 >= 1 ? +(v * 100).toPrecision(3) + '%' : (v * 100).toPrecision(2) + '%') : (Math.abs(v) >= 1e4 ? v.toExponential(0) : +v.toPrecision(4) + '');

  // Line / scatter chart. series: [{ name, color, pts: [{ x, y, lo, hi, tip }], dash, noMarkers }]
  function lineChart(o) {
    const longest = Math.max(0, ...o.series.filter(s => s.name && !s.noLabel).map(s => s.name.length), ...(o.refY || []).map(r => r.label.length));
    const W = o.w || 640, H = o.h || 300, m = { l: 62, r: Math.max(o.right || 0, 24 + longest * 6.4), t: 14, b: 44 };
    const pts = o.series.flatMap(s => s.pts).filter(p => p.y !== null && isFinite(p.y));
    if (!pts.length) return `<p class="note">No data to plot yet.</p>`;
    let x0 = o.xMin !== undefined ? o.xMin : Math.min(...pts.map(p => p.x)), x1 = o.xMax !== undefined ? o.xMax : Math.max(...pts.map(p => p.x));
    if (x0 === x1) { x0 -= 1; x1 += 1; }
    const ys = pts.flatMap(p => [p.y, p.lo, p.hi]).filter(v => v !== null && v !== undefined && isFinite(v) && (!o.logY || v > 0));
    let y0 = o.yMin !== undefined ? o.yMin : Math.min(...ys), y1 = o.yMax !== undefined ? o.yMax : Math.max(...ys);
    if (o.logY && o.logYExact) { /* keep the given range */ }
    else if (o.logY) { y0 = Math.pow(10, Math.floor(Math.log10(Math.max(1e-9, y0)))); y1 = Math.pow(10, Math.ceil(Math.log10(Math.max(y1, y0 * 10)))); }
    else { if (!o.yMinFixed) y0 = Math.min(0, y0); y1 = y1 === y0 ? y0 + 1 : y1 * 1.08; }
    const lx = v => o.logX ? Math.log10(v) : v;
    const X = v => m.l + (lx(v) - lx(x0)) / ((lx(x1) - lx(x0)) || 1) * (W - m.l - m.r);
    const Y = v => o.logY ? H - m.b - (Math.log10(v) - Math.log10(y0)) / (Math.log10(y1) - Math.log10(y0)) * (H - m.t - m.b) : H - m.b - (v - y0) / (y1 - y0) * (H - m.t - m.b);
    let h = '';
    (o.shade || []).forEach(sh => { const a = X(Math.max(x0, sh.x0)), b = X(Math.min(x1, sh.x1)); if (b > a) h += `<rect x="${a}" y="${m.t}" width="${b - a}" height="${H - m.t - m.b}" fill="var(--coral-bg)" opacity="0.7"/>` + T((a + b) / 2, m.t + 12, sh.label, { s: 11, c: 'var(--coral-dark)' }); });
    const yt = o.yTicks || (o.logY ? logTicks(y0, y1) : ticks(y0, y1));
    yt.forEach(v => { h += `<line x1="${m.l}" x2="${W - m.r}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--border)" stroke-width="1"/>` + T(m.l - 6, Y(v) + 4, o.yFmt ? o.yFmt(v) : o.logY ? `10<tspan dy="-5" font-size="9">${sup(Math.round(Math.log10(v)))}</tspan>` : fmtTick(v, o.pctY), { a: 'end', s: 11 }); });
    const xt = o.xTicks || (o.logX ? logTicks(x0, x1) : ticks(x0, x1, 6));
    xt.forEach(v => { h += `<line x1="${X(v)}" x2="${X(v)}" y1="${H - m.b}" y2="${H - m.b + 4}" stroke="var(--border-strong)"/>` + T(X(v), H - m.b + 17, o.xFmt ? o.xFmt(v) : fmtTick(v), { s: 11 }); });
    h += `<line x1="${m.l}" x2="${W - m.r}" y1="${H - m.b}" y2="${H - m.b}" stroke="var(--border-strong)"/>`;
    (o.refY || []).forEach(r => { if (r.y >= y0 && r.y <= y1) h += `<line x1="${m.l}" x2="${W - m.r}" y1="${Y(r.y)}" y2="${Y(r.y)}" stroke="var(--text2)" stroke-dasharray="4 4"/>` + T(W - m.r + 4, Y(r.y) + 4, r.label, { a: 'start', s: 11 }); });
    h += T((m.l + W - m.r) / 2, H - 8, o.xLabel || '', { s: 12, c: 'var(--text2)' });
    h += T(14, (m.t + H - m.b) / 2, o.yLabel || '', { s: 12, c: 'var(--text2)', rot: -90 });
    const ends = [];
    o.series.forEach(s => {
      const P = s.pts.filter(p => p.y !== null && isFinite(p.y) && (!o.logY || p.y > 0));
      if (!P.length) return;
      if (s.band) h += `<path d="M${P.map(p => `${X(p.x)},${Y(p.hi)}`).join('L')}L${P.slice().reverse().map(p => `${X(p.x)},${Y(p.lo)}`).join('L')}Z" fill="${s.color}" opacity="0.15"/>`;
      if (P.length > 1 && !s.noLine) h += `<polyline points="${P.map(p => `${X(p.x)},${Y(p.y)}`).join(' ')}" fill="none" stroke="${s.color}" stroke-width="${s.width || 2}" stroke-opacity="${s.opacity || 1}" ${s.dash ? 'stroke-dasharray="6 5"' : ''} stroke-linejoin="round" stroke-linecap="round"/>`;
      if (!s.noMarkers) P.forEach(p => {
        if (!s.band && p.lo !== undefined && p.lo !== null && p.hi !== null && (!o.logY || p.lo > 0)) h += `<line x1="${X(p.x)}" x2="${X(p.x)}" y1="${Y(p.lo)}" y2="${Y(p.hi)}" stroke="${s.color}" stroke-width="1.5"/>`;
        h += `<circle cx="${X(p.x)}" cy="${Y(p.y)}" r="4.5" fill="${s.color}" stroke="var(--surface)" stroke-width="2"/>`;
        h += `<circle cx="${X(p.x)}" cy="${Y(p.y)}" r="12" fill="transparent" data-tip="${esc(p.tip || `${s.name}: ${p.y}`)}"/>`;
      });
      if (s.name && !s.noLabel) ends.push({ y: Y(P[P.length - 1].y), x: X(P[P.length - 1].x), name: s.name });
    });
    ends.sort((a, b) => a.y - b.y); for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 14) ends[i].y = ends[i - 1].y + 14;
    ends.forEach(e => h += T(W - m.r + 8, e.y + 4, esc(e.name), { a: 'start', s: 11.5, c: 'var(--text)' }));
    return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(o.aria || o.yLabel || 'chart')}">${h}</svg>`;
  }

  // Horizontal bars. rows: [{ label, value, color, tip, text, lo, hi }]
  function barChart(o) {
    const rows = o.rows, W = o.w || 640, rowH = 30, m = { l: o.left || 170, r: 90, t: 6, b: 24 }, H = m.t + m.b + rows.length * rowH;
    const vmax = o.max || Math.max(1e-12, ...rows.map(r => Math.max(r.value || 0, r.hi || 0)));
    const X = v => m.l + v / vmax * (W - m.l - m.r);
    let h = '';
    ticks(0, vmax, 4).forEach(v => { h += `<line x1="${X(v)}" x2="${X(v)}" y1="${m.t}" y2="${H - m.b}" stroke="var(--border)"/>` + T(X(v), H - 8, fmtTick(v, o.pct), { s: 11 }); });
    rows.forEach((r, i) => {
      const y = m.t + i * rowH + 5, bh = 18, w = Math.max(0, X(r.value || 0) - m.l);
      h += T(m.l - 8, y + 13, esc(r.label), { a: 'end', s: 12, c: 'var(--text)' });
      if (w > 0) h += `<path d="M${m.l},${y} h${Math.max(0, w - 4)} a4,4 0 0 1 4,4 v${bh - 8} a4,4 0 0 1 -4,4 h${-Math.max(0, w - 4)} Z" fill="${r.color || 'var(--s1)'}"/>`;
      if (r.lo !== undefined && r.hi !== undefined && r.hi > r.lo) h += `<line x1="${X(r.lo)}" x2="${X(r.hi)}" y1="${y + bh / 2}" y2="${y + bh / 2}" stroke="var(--text)" stroke-width="1.5"/>`;
      h += T(X(Math.max(r.value || 0, r.hi || 0)) + 6, y + 13, esc(r.text !== undefined ? r.text : fmtTick(r.value, o.pct)), { a: 'start', s: 11.5, c: 'var(--text)' });
      h += `<rect x="0" y="${y - 4}" width="${W}" height="${rowH}" fill="transparent" data-tip="${esc(r.tip || r.label)}"/>`;
    });
    h += `<line x1="${m.l}" x2="${m.l}" y1="${m.t}" y2="${H - m.b}" stroke="var(--border-strong)"/>`;
    return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(o.aria || 'bar chart')}">${h}</svg>`;
  }

  // Heatmap. M[r][c] in [0, vmax]; rowLab, colLab arrays; tip(r, c) text.
  function heatmap(o) {
    const R = o.M.length, C = o.M[0].length, cell = o.cell || Math.max(4, Math.min(28, Math.floor(560 / C))), m = { l: o.left || 70, t: o.top || 24, r: 70, b: 10 };
    const W = m.l + C * cell + m.r, H = m.t + R * cell + m.b;
    const vmax = o.vmax || Math.max(1e-12, ...o.M.flat());
    let h = '';
    for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) {
      const v = o.M[r][c]; if (v === null) continue;
      const pctv = Math.round(100 * Math.min(1, v / vmax));
      h += `<rect x="${m.l + c * cell}" y="${m.t + r * cell}" width="${cell - (cell > 6 ? 1 : 0)}" height="${cell - (cell > 6 ? 1 : 0)}" style="fill:color-mix(in oklab, var(--seq-hi) ${pctv}%, var(--seq-lo))" data-tip="${esc(o.tip(r, c))}"/>`;
    }
    (o.rowLab || []).forEach((l, r) => { if (l) h += T(m.l - 6, m.t + r * cell + cell / 2 + 4, l, { a: 'end', s: 11 }); });
    (o.colLab || []).forEach((l, c) => { if (l) h += T(m.l + c * cell + cell / 2, m.t - 7, l, { s: 11 }); });
    (o.blocks || []).forEach(b => { h += `<rect x="${m.l + b.c0 * cell}" y="${m.t + b.r0 * cell}" width="${(b.c1 - b.c0) * cell}" height="${(b.r1 - b.r0) * cell}" fill="none" stroke="var(--border-strong)" stroke-width="1"/>`; });
    // colour key
    const kx = m.l + C * cell + 18, kh = Math.min(140, R * cell);
    for (let i = 0; i < 20; i++) h += `<rect x="${kx}" y="${m.t + kh - (i + 1) * kh / 20}" width="12" height="${kh / 20 + 0.5}" style="fill:color-mix(in oklab, var(--seq-hi) ${Math.round(i / 19 * 100)}%, var(--seq-lo))"/>`;
    h += T(kx + 16, m.t + 8, o.keyFmt ? o.keyFmt(vmax) : fmtTick(vmax), { a: 'start', s: 10.5 }) + T(kx + 16, m.t + kh, '0', { a: 'start', s: 10.5 });
    return `<svg class="chart" viewBox="0 0 ${W} ${H}" style="max-width:${W}px" role="img" aria-label="${esc(o.aria || 'heatmap')}">${h}</svg>`;
  }

  // Tooltip for every mark with data-tip.
  const tip = document.createElement('div'); tip.className = 'viz-tip'; tip.hidden = true; document.body.appendChild(tip);
  root.addEventListener('mousemove', e => {
    const t = e.target.closest && e.target.closest('[data-tip]');
    if (!t) { tip.hidden = true; return; }
    tip.textContent = t.getAttribute('data-tip'); tip.hidden = false;
    const x = Math.min(window.innerWidth - tip.offsetWidth - 8, e.clientX + 14), y = e.clientY + 14;
    tip.style.left = x + 'px'; tip.style.top = y + 'px';
  });
  root.addEventListener('mouseleave', () => tip.hidden = true);

  // ---------------- sections ----------------
  const panel = (id, title, look, body) => `<div class="panel res" id="${id}"><h3>${title}</h3>${look ? `<p class="look"><b>What to look for:</b> ${look}</p>` : ''}${body}</div>`;

  function tiles(S) {
    const N = S.shots, eps = epsOf(S.fails, N), nx = (S.d * S.d - 1) / 2;
    const dp = S.evRound ? S.evRound.reduce((a, b) => a + b, 0) / (N * NR * nx) : null;
    const physZ = S.totalZ / N;
    const t = (lab, val, sub) => `<div class="stat"><span>${lab}</span><b>${val}</b>${sub ? `<span>${sub}</span>` : ''}</div>`;
    return `<div class="stats">
      ${t('Logical error after 8 rounds', fmtPct(S.fails / N), `± ${fmtPct(se(S.fails, N))} · ${S.fails.toLocaleString()} failures`)}
      ${t('Error per round ε', fmtPct(eps.e, 3), eps.e !== null ? `${fmtPct(eps.lo, 3)} to ${fmtPct(eps.hi, 3)}` : 'too many failures to fit')}
      ${t('Z errors per shot (hidden)', physZ.toFixed(2), S.src ? `drift ${(S.src.drift / N).toFixed(2)}, hardware ${((S.src.gate + S.src.idle + S.src.hook) / N).toFixed(2)}` : '')}
      ${t('Wrong readouts per shot', S.mTot !== undefined ? (S.mTot / N).toFixed(2) : '—', 'hidden from the decoder')}
      ${t('Detection probability', dp !== null ? fmtPct(dp) : '—', 'per check per round')}
    </div>`;
  }

  function noiseShade(S) {
    const tm = S.timing; if (!tm || !tm.nNoisy) return [];
    // rounds on the x axis: round r (1…8) ends at r·T; show the window the drift is on.
    const end = tm.tn + tm.dur;
    return [{ x0: 0.5 + tm.tn / tm.T, x1: 0.5 + Math.min(end, NR * tm.T) / tm.T, label: 'drift on' }];
  }

  function secLogical(S) {
    const N = S.shots, eps = epsOf(S.fails, N);
    const pts = S.logR.map((k, r) => ({ x: r + 1, y: k / N, lo: Math.max(0, k / N - se(k, N)), hi: k / N + se(k, N), tip: `After round ${r + 1}: ${fmtPct(k / N)} ± ${fmtPct(se(k, N))} (${k.toLocaleString()} of ${N.toLocaleString()} shots)` }));
    const series = [{ name: 'this run', color: 'var(--s1)', pts }];
    if (eps.e !== null) series.push({ name: `fit, ε = ${fmtPct(eps.e, 3)}/round`, color: 'var(--s2)', dash: true, noMarkers: true, pts: Array.from({ length: 41 }, (_, i) => { const r = i * NR / 40; return { x: r, y: (1 - Math.pow(1 - 2 * eps.e, r)) / 2 }; }) });
    const cmp = $('res-cmp') && $('res-cmp').value ? history.find(h => h.id === +$('res-cmp').value) : null;
    if (cmp && cmp.S.logR) series.push({ name: 'compared run', color: 'var(--s3)', pts: cmp.S.logR.map((k, r) => ({ x: r + 1, y: k / cmp.S.shots, lo: Math.max(0, k / cmp.S.shots - se(k, cmp.S.shots)), hi: k / cmp.S.shots + se(k, cmp.S.shots), tip: `${cmp.label}, after round ${r + 1}: ${fmtPct(k / cmp.S.shots)}` })) });
    const opts = history.filter(h => h !== cur).map(h => `<option value="${h.id}">${esc(h.time.toLocaleTimeString())} · ${esc(h.label)}</option>`).join('');
    return panel('res-logical', 'Logical error against rounds',
      'a straight, steady climb means a constant error per round (hardware noise); a bend or step that lines up with the shaded drift window means the drift is causing the failures. ε is the error per round that would give the same result after 8 rounds: P<sub>L</sub>(r) = (1 − (1 − 2ε)<sup>r</sup>)/2.',
      `<div class="row" style="margin-top:0"><label for="res-cmp">Compare with</label><select id="res-cmp"><option value="">(no other run)</option>${opts}</select></div>` +
      lineChart({ series, shade: noiseShade(S), xMin: 0, xMax: NR + 0.5, xTicks: [1, 2, 3, 4, 5, 6, 7, 8], xLabel: 'round', yLabel: 'logical error probability', pctY: true, aria: 'Logical error probability against round' }));
  }

  function secDetection(S) {
    if (!S.detRC) return panel('res-det', 'Detection probability per round', '', '<p class="note">This result has no per-check detection data. Run again to see it.</p>');
    const N = S.shots, nx = (S.d * S.d - 1) / 2, names = Array.from({ length: nx }, (_, i) => 'X' + (i + 1));
    const M = Array.from({ length: nx }, (_, i) => Array.from({ length: NR }, (_, r) => S.detRC[r * nx + i] / N));
    const mean = Array.from({ length: NR }, (_, r) => M.reduce((a, row) => a + row[r], 0) / nx);
    const lo = Array.from({ length: NR }, (_, r) => Math.min(...M.map(row => row[r]))), hi = Array.from({ length: NR }, (_, r) => Math.max(...M.map(row => row[r])));
    const line = lineChart({ series: [{ name: 'mean of all checks', color: 'var(--s1)', band: true, pts: mean.map((y, r) => ({ x: r + 1, y, lo: lo[r], hi: hi[r], tip: `Round ${r + 1}: mean ${fmtPct(y)}, checks range ${fmtPct(lo[r])} to ${fmtPct(hi[r])}` })) }],
      shade: noiseShade(S), xMin: 0.5, xMax: NR + 0.5, xTicks: [1, 2, 3, 4, 5, 6, 7, 8], xLabel: 'round', yLabel: 'detection probability', pctY: true, h: 240, aria: 'Detection probability per round' });
    const hm = heatmap({ M, rowLab: names, colLab: Array.from({ length: NR }, (_, r) => 'R' + (r + 1)), cell: 30, tip: (i, r) => `${names[i]}, round ${r + 1}: fires in ${fmtPct(M[i][r])} of shots`, keyFmt: v => fmtPct(v, 1), aria: 'Detection probability per check and round' });
    return panel('res-det', 'Detection probability per round',
      'how often a check reports a change. Before the drift starts, only hardware errors make detections, so this sets the floor. A rise inside the drift window shows when the drift is strong enough to flip qubits. The band is the spread between checks; checks on the boundary see fewer data qubits, so they fire less.',
      `<div class="two res-two"><div>${line}</div><div>${hm}<p class="note">Each cell: one X check (row) in one round (column).</p></div></div>`);
  }

  function secCorr(S) {
    if (!S.pairs || !S.detRC) return '';
    const N = S.shots, nx = (S.d * S.d - 1) / 2, K = NR * nx, L = SLAB.lattice();
    const xs = Array.from({ length: K }, (_, k) => S.detRC[k] / N);
    const P = Array.from({ length: K }, () => new Float64Array(K));
    S.pairs.forEach(([a, b, c]) => { const v = pij(xs[a], xs[b], c / N); P[a][b] = v; P[b][a] = v; });
    // averages by type of pair
    const sameCheck = Array(NR).fill(0), sameCheckN = Array(NR).fill(0);
    let nbr = 0, nbrN = 0, far = 0, farN = 0;
    const neighbours = new Set();
    if (L && L.X.length === nx) L.X.forEach((a, i) => L.X.forEach((b, j) => { if (j > i && a.qs.some(q => b.qs.includes(q))) neighbours.add(i + ',' + j); }));
    for (let a = 0; a < K; a++) for (let b = a + 1; b < K; b++) {
      const ra = Math.floor(a / nx), ia = a % nx, rb = Math.floor(b / nx), ib = b % nx, v = P[a][b];
      if (ia === ib) { sameCheck[rb - ra] += v; sameCheckN[rb - ra]++; }
      else if (ra === rb) { const key = Math.min(ia, ib) + ',' + Math.max(ia, ib); if (neighbours.has(key)) { nbr += v; nbrN++; } else { far += v; farN++; } }
    }
    const gap = sameCheck.map((v, g) => sameCheckN[g] ? v / sameCheckN[g] : null).slice(1);
    let vmax = 1e-6; P.forEach(r => r.forEach(v => { if (v > vmax) vmax = v; }));
    const lab = k => `X${k % nx + 1} R${Math.floor(k / nx) + 1}`;
    const rowLab = Array.from({ length: K }, (_, k) => k % nx === 0 ? 'R' + (Math.floor(k / nx) + 1) : '');
    const blocks = Array.from({ length: NR }, (_, r) => ({ r0: r * nx, r1: (r + 1) * nx, c0: r * nx, c1: (r + 1) * nx }));
    const hm = heatmap({ M: P.map(r => Array.from(r)), rowLab, colLab: [], cell: K > 40 ? 6 : 13, left: 40, top: 8, vmax, blocks, tip: (a, b) => a === b ? lab(a) : `${lab(a)} ↔ ${lab(b)}: p = ${fmtPct(P[a][b], 3)}`, keyFmt: v => fmtPct(v, 2), aria: 'Detector correlation matrix' });
    const line = lineChart({ series: [{ name: 'same check', color: 'var(--s1)', pts: gap.map((y, g) => ({ x: g + 1, y: y > 0 ? y : null, tip: `Same check, ${g + 1} round${g ? 's' : ''} apart: mean p = ${fmtPct(y, 3)}` })) }],
      refY: nbrN ? [{ y: nbr / nbrN, label: `neighbours, same round` }] : [], logY: true, xMin: 0.5, xMax: NR - 0.5, xTicks: [1, 2, 3, 4, 5, 6, 7], xLabel: 'rounds apart', yLabel: 'mean correlation p (log)', h: 260, aria: 'Correlation of the same check against rounds apart' });
    return panel('res-corr', 'Detector correlations p<sub>ij</sub>',
      'p<sub>ij</sub> estimates how often one error flips both detectors i and j. Pairs one round apart on the same check come from wrong readouts; neighbouring checks in the same round come from data-qubit errors. Independent errors leave nothing further out. <b>Slow drift does:</b> a correlation that stays high many rounds apart is the drift\'s memory showing up in the syndrome, and it is exactly what a standard decoder assumes is not there.',
      `<div class="two res-two"><div>${line}<p class="note">${gap[0] !== null ? `1 round apart: ${fmtPct(gap[0], 3)}; ${NR - 1} rounds apart: ${fmtPct(gap[NR - 2], 3)}.` : ''} Distant checks in the same round: ${farN ? fmtPct(far / farN, 3) : '—'}.</p></div><div>${hm}<p class="note">All ${K} detectors (X check × round), grouped by round; hover a cell for the pair.</p></div></div>`);
  }

  const SRC = [['drift', 'Drift (OU / steady)', 'var(--s1)'], ['gate', 'Gate errors (CNOT, H)', 'var(--s2)'], ['idle', 'Idle dephasing (T₂)', 'var(--s3)'], ['hook', 'Hook errors', 'var(--s4)']];
  function secSources(S) {
    const N = S.shots;
    if (!S.src) return '';
    const rows = SRC.map(([k, lab, col]) => ({ label: lab, value: S.src[k] / N, color: col, text: (S.src[k] / N).toFixed(3), tip: `${lab}: ${(S.src[k] / N).toFixed(3)} Z errors per shot (${S.src[k].toLocaleString()} in ${N.toLocaleString()} shots)` }));
    if (S.src.ancRead || S.src.ancKick) {
      rows.push({ label: 'Ancilla drift: Z kicks', value: (S.src.ancKick || 0) / N, color: 'var(--s1)', text: ((S.src.ancKick || 0) / N).toFixed(3), tip: `Data-qubit Z errors kicked back from drifting Z-check ancillas: ${((S.src.ancKick || 0) / N).toFixed(3)} per shot` });
      rows.push({ label: 'Ancilla drift: readouts', value: (S.src.ancRead || 0) / N, color: 'var(--s1)', text: ((S.src.ancRead || 0) / N).toFixed(3), tip: `X-check readouts turned by ancilla drift: ${((S.src.ancRead || 0) / N).toFixed(3)} per shot (also counted in wrong readouts)` });
    }
    rows.push({ label: 'Wrong readouts', value: (S.mTot || 0) / N, color: 'var(--s5)', text: ((S.mTot || 0) / N).toFixed(3), tip: `Wrong readouts: ${((S.mTot || 0) / N).toFixed(3)} per shot` });
    const budget = cur && cur.budget ? budgetChart(cur.budget) : '';
    return panel('res-src', 'Where the errors come from',
      'which source makes the most errors. The second chart answers the question that matters more: how much the logical error rate drops when you remove one source (the way hardware papers build an error budget). A source can make many errors and still cost little if the decoder handles it well.',
      `${barChart({ rows, aria: 'Errors per shot by source' })}<p class="note">Errors per shot, all hidden from the decoder. Hook errors count each data qubit they hit.</p>
       <div class="row"><button id="res-budget" class="primary">Build the logical error budget</button><label for="res-bn">shots per case</label><input type="number" id="res-bn" value="5000" min="500" max="20000" step="500"><span class="note" id="res-bmsg">Runs the current settings 6 times: everything on, then each source switched off.</span></div>
       <div id="res-budgetbox">${budget}</div>`);
  }
  function budgetChart(b) {
    const base = b.find(x => x.key === 'all');
    const rows = b.map(x => {
      const e = epsOf(x.fails, x.shots);
      return { label: x.label, value: e.e || 0, lo: e.lo || 0, hi: e.hi || 0, color: x.key === 'all' ? 'var(--text2)' : SRC.concat([['readout', '', 'var(--s5)']]).find(s => s[0] === x.key)[2], text: fmtPct(e.e, 3), tip: `${x.label}: ε = ${fmtPct(e.e, 3)} per round (${x.fails} failures in ${x.shots.toLocaleString()} shots)` };
    });
    const eb = epsOf(base.fails, base.shots).e || 0;
    const share = b.filter(x => x.key !== 'all').map(x => { const e = epsOf(x.fails, x.shots).e || 0; return { label: x.label.replace('without ', ''), value: Math.max(0, eb - e), color: SRC.concat([['readout', '', 'var(--s5)']]).find(s => s[0] === x.key)[2], text: eb ? `${Math.round(100 * Math.max(0, eb - e) / eb)}% of ε` : '—', tip: `Removing ${x.label.replace('without ', '')} lowers ε by ${fmtPct(Math.max(0, eb - e), 3)}` }; });
    return `<div class="two res-two"><div><p class="note" style="margin:6px 0">Error per round ε, everything on and with each source removed:</p>${barChart({ rows, pct: true, aria: 'Logical error per round with each source removed' })}</div>
      <div><p class="note" style="margin:6px 0">How much each source adds to ε (the drop when it is removed):</p>${barChart({ rows: share, pct: true, aria: 'Contribution of each source to the logical error' })}<p class="note">Shares can add up to more or less than 100%: sources interact (two errors together can fail where each alone would not).</p></div></div>`;
  }

  function secDecoder(S) {
    const c = S.check; if (!c) return panel('res-dec', 'Did the decoder read the hidden errors right?', '', '<p class="note">Needs gate or readout errors.</p>');
    const mAll = c.mTP + c.mMiss, N = S.shots;
    const rows = [
      { label: 'Wrong readouts read right', value: mAll ? c.mTP / mAll : 0, color: 'var(--s1)', text: fmtPct(mAll ? c.mTP / mAll : null, 1), tip: `${c.mTP.toLocaleString()} of ${mAll.toLocaleString()} wrong readouts were paired in time on the right check and round` },
      { label: 'Hooks spotted', value: c.hN ? c.hTP / c.hN : 0, color: 'var(--s4)', text: fmtPct(c.hN ? c.hTP / c.hN : null, 1), tip: `${c.hTP.toLocaleString()} of ${c.hN.toLocaleString()} hook faults had their detections paired together` }
    ];
    const lr = [
      { label: 'Read everything right', value: c.shotsClean ? c.failClean / c.shotsClean : 0, color: 'var(--s3)', text: fmtPct(c.shotsClean ? c.failClean / c.shotsClean : null), tip: `${c.failClean} logical errors in ${c.shotsClean.toLocaleString()} shots` },
      { label: 'Misread something', value: c.shotsMiss ? c.failMiss / c.shotsMiss : 0, color: 'var(--s2)', text: fmtPct(c.shotsMiss ? c.failMiss / c.shotsMiss : null), tip: `${c.failMiss} logical errors in ${c.shotsMiss.toLocaleString()} shots` }
    ];
    return panel('res-dec', 'Did the decoder read the hidden errors right?',
      'the decoder sees only detections. Here its reading is checked against what really happened. Drift that flips a qubit and flips it back looks like a bad readout, so false alarms rise with long-memory drift.',
      `<div class="two res-two"><div>${barChart({ rows, pct: true, max: 1, aria: 'Share of hidden errors read correctly' })}<p class="note">False alarms (a bad readout called where there was none): <b>${(1000 * c.mFA / N).toFixed(1)} per 1,000 shots</b>.</p></div>
       <div>${barChart({ rows: lr, pct: true, aria: 'Logical error rate by whether the decoder misread' })}<p class="note">Logical error after 8 rounds, split by whether the decoder misread at least one wrong readout or hook in that shot.</p></div></div>`);
  }

  function secLatency(S) {
    const h = S.latHistPerCycle; if (!h || !S.det) return '';
    const N = S.shots, tm = S.timing || { T: 1000 };
    const rows = h.map((k, i) => ({ label: i < NR ? `${i * tm.T}–${(i + 1) * tm.T} ns` : `≥ ${NR * tm.T} ns`, value: k / N, color: 'var(--s1)', text: fmtPct(k / N, 1), tip: `${k.toLocaleString()} shots had their first detection ${i < NR ? `between ${i * tm.T} and ${(i + 1) * tm.T} ns` : `after ${NR * tm.T} ns`} after the drift started` })).filter((r, i) => h[i] || i < NR);
    return panel('res-lat', 'How quickly the code notices the drift',
      'the time from the drift starting to the first detection that reaches the decoder. Strong or fast drift is caught in the first round or two; weak or slowly building drift takes several rounds, or is never seen.',
      barChart({ rows, pct: true, left: 130, aria: 'First detection time after the drift starts' }) + `<p class="note">${S.det.toLocaleString()} of ${N.toLocaleString()} shots had a detection after the drift started; mean ${S.latMean ? Math.round(S.latMean) + ' ns' : '—'}, median ${S.latMed ? Math.round(S.latMed) + ' ns' : '—'}.</p>`);
  }

  // ---------------- sweep ----------------
  const PARAMS = {
    tc: { label: 'Drift memory τc (ns)', vals: '50, 100, 200, 500, 1000, 2000, 5000', set: (o, v) => { o.tc = v; o.type = 'ou'; }, logX: true },
    f: { label: 'Drift strength (kHz)', vals: '20, 40, 60, 80, 100, 140', set: (o, v) => { o.f_MHz = v / 1000; } },
    T: { label: 'Cycle time T (ns)', vals: '600, 800, 1000, 1500, 2000', set: (o, v) => { o.T = v; } },
    pm: { label: 'Readout error (%)', vals: '0.25, 0.5, 0.77, 1, 1.5, 2', set: (o, v) => { o.pm = v / 100; } },
    p2: { label: 'CNOT error (%)', vals: '0.1, 0.2, 0.33, 0.5, 0.75, 1', set: (o, v) => { o.p2 = v / 100; } },
    T2: { label: 'Idle T₂ (µs)', vals: '20, 50, 89, 150, 300', set: (o, v) => { o.T2_us = v; }, logX: true }
  };
  let sweep = null;              // { param, pts: [{ v, d, fails, shots }] }
  function mapNoisy(inp, d) {
    const d0 = inp.d, n = inp.noisy.length;
    if (!n) return [];
    if (n === d0 * d0) return Array.from({ length: d * d }, (_, q) => q);
    const out = new Set(inp.noisy.map(q => { const r = Math.floor(q / d0), c = q % d0; return Math.round(r / (d0 - 1) * (d - 1)) * d + Math.round(c / (d0 - 1) * (d - 1)); }));
    return [...out];
  }
  function runOnce(inp, shots, onProg) {
    return new Promise(resolve => {
      SLAB.setInputs(inp);
      let lastT = Date.now(), finished = false;
      const watch = setInterval(() => { if (finished) return clearInterval(watch); if (stopFlag || Date.now() - lastT > 8000) { finished = true; clearInterval(watch); SLAB.stopRun(); resolve(null); } }, 500);
      SLAB.computeStats(shots, false, done => { lastT = Date.now(); onProg && onProg(done); }, sum => { finished = true; clearInterval(watch); resolve(sum); });
    });
  }
  async function runSweep() {
    if (busy) return;
    const key = $('res-sp').value, P = PARAMS[key];
    const vals = $('res-sv').value.split(/[,\s]+/).map(Number).filter(v => isFinite(v) && v > 0);
    const shots = Math.max(500, Math.min(20000, Math.round(+$('res-sn').value || 5000)));
    const ds = [3, 5].filter(d => $('res-sd' + d).checked);
    if (!vals.length || !ds.length) { $('res-smsg').textContent = 'Enter at least one value and tick a distance.'; return; }
    const orig = SLAB.getInputs();
    busy = true; stopFlag = false; sweep = { param: key, pts: [], base: describe(orig) };
    $('res-srun').disabled = true; $('res-sstop').disabled = false;
    let i = 0; const total = vals.length * ds.length;
    for (const d of ds) for (const v of vals) {
      if (stopFlag) break;
      const inp = JSON.parse(JSON.stringify(orig)); inp.d = d; inp.noisy = mapNoisy(orig, d); P.set(inp, v);
      i++;
      const sum = await runOnce(inp, shots, done => { $('res-smsg').textContent = `Point ${i} of ${total} (d = ${d}, ${P.label} = ${v}): ${done.toLocaleString()} / ${shots.toLocaleString()} shots…`; });
      if (!sum) { $('res-smsg').textContent = 'Sweep stopped.'; break; }
      sweep.pts.push({ v, d, fails: sum.fails, shots: sum.shots, mTot: sum.mTot, check: sum.check });
      drawSweep();
    }
    SLAB.setInputs(orig);
    busy = false; $('res-srun').disabled = false; $('res-sstop').disabled = true;
    if (!stopFlag) $('res-smsg').textContent = `Done: ${sweep.pts.length} points. Your Lab settings are back as they were.`;
  }
  function drawSweep() {
    const box = $('res-sweepbox'); if (!box || !sweep || !sweep.pts.length) return;
    const P = PARAMS[sweep.param], cols = { 3: 'var(--s1)', 5: 'var(--s2)' };
    const series = [3, 5].map(d => ({ name: `d = ${d}`, color: cols[d], pts: sweep.pts.filter(p => p.d === d).sort((a, b) => a.v - b.v).map(p => { const e = epsOf(p.fails, p.shots); return { x: p.v, y: e.e, lo: e.lo, hi: e.hi, tip: `d = ${d}, ${P.label} = ${p.v}: ε = ${fmtPct(e.e, 3)} per round (${p.fails} failures in ${p.shots.toLocaleString()})` }; }) })).filter(s => s.pts.length);
    const vs = [...new Set(sweep.pts.map(p => p.v))].sort((a, b) => a - b);
    const lam = vs.map(v => { const a = sweep.pts.find(p => p.v === v && p.d === 3), b = sweep.pts.find(p => p.v === v && p.d === 5); if (!a || !b) return null; const ea = epsOf(a.fails, a.shots).e, eb = epsOf(b.fails, b.shots).e; if (!ea || !eb) return null; const r = ea / eb, rel = Math.sqrt(1 / Math.max(a.fails, 1) + 1 / Math.max(b.fails, 1)); return { x: v, y: r, lo: r * (1 - rel), hi: r * (1 + rel), tip: `${P.label} = ${v}: Λ = ε3 / ε5 = ${r.toFixed(2)}` }; }).filter(Boolean);
    let h = `<div class="two res-two"><div>${lineChart({ series, logY: true, logX: P.logX, xLabel: P.label, yLabel: 'logical error per round ε', aria: 'Error per round against the swept setting' })}</div>`;
    h += `<div>${lam.length ? lineChart({ series: [{ name: 'Λ = ε₃ / ε₅', color: 'var(--s3)', pts: lam }], refY: [{ y: 1, label: 'no gain from d = 5' }], logX: P.logX, yMin: 0, xLabel: P.label, yLabel: 'suppression Λ', right: 130, aria: 'Suppression factor against the swept setting' }) : '<p class="note">Tick both distances to see Λ, how much d = 5 improves on d = 3. Above 1 the bigger code helps; at 1 it no longer does.</p>'}</div></div>`;
    h += `<div class="tw"><table class="simple"><tr><th>${P.label}</th><th>d</th><th>shots</th><th>failures</th><th>logical error (8 rounds)</th><th>ε per round</th>${sweep.pts.some(p => p.check) ? '<th>wrong readouts read right</th><th>false alarms / 1,000</th>' : ''}</tr>${sweep.pts.map(p => { const e = epsOf(p.fails, p.shots), c = p.check; return `<tr><td>${p.v}</td><td>${p.d}</td><td>${p.shots.toLocaleString()}</td><td>${p.fails.toLocaleString()}</td><td>${fmtPct(p.fails / p.shots)}</td><td>${fmtPct(e.e, 3)}</td>${c ? `<td>${fmtPct(c.mTP / Math.max(1, c.mTP + c.mMiss), 1)}</td><td>${(1000 * c.mFA / p.shots).toFixed(1)}</td>` : ''}</tr>`; }).join('')}</table></div>
      <div class="row"><button id="res-scsv">Download sweep CSV</button><span class="note">Base settings: ${esc(sweep.base)}.</span></div>`;
    box.innerHTML = h;
    $('res-scsv').onclick = () => download(`sweep_${sweep.param}.csv`, [['value', 'd', 'shots', 'failures', 'logical_error_8_rounds', 'eps_per_round', 'eps_low', 'eps_high'].join(','), ...sweep.pts.map(p => { const e = epsOf(p.fails, p.shots); return [p.v, p.d, p.shots, p.fails, p.fails / p.shots, e.e, e.lo, e.hi].join(','); })].join('\n'));
  }
  function secSweep() {
    const opts = Object.entries(PARAMS).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('');
    return panel('res-sweep', 'Sweep a setting',
      'how the error per round changes with one setting while everything else stays as in the Lab tab, for d = 3 and d = 5. On the right, Λ = ε<sub>3</sub>/ε<sub>5</sub>: how many times better the bigger code is. Λ above 1 means adding qubits helps; where it falls toward 1, the noise has beaten the code. Sweeping τc shows directly whether slow drift takes away the benefit of a bigger code.',
      `<div class="row" style="margin-top:0;gap:8px;flex-wrap:wrap"><label for="res-sp">Setting</label><select id="res-sp">${opts}</select>
        <label for="res-sv">Values</label><input class="txt" id="res-sv" style="width:240px">
        <label for="res-sn">Shots per point</label><input type="number" id="res-sn" value="5000" min="500" max="20000" step="500">
        <label class="chk"><input type="checkbox" id="res-sd3" checked> d = 3</label><label class="chk"><input type="checkbox" id="res-sd5" checked> d = 5</label>
        <button id="res-srun" class="primary">Run sweep</button><button id="res-sstop" disabled>Stop</button></div>
       <p class="note" id="res-smsg">Uses all your Lab settings except the one being swept. Larger d and longer sweeps take a few minutes in the browser.</p>
       <div id="res-sweepbox"></div>`);
  }

  // ---------------- run history ----------------
  function secHistory() {
    if (!history.length) return '';
    const rows = history.map(h => { const S = h.S, e = epsOf(S.fails, S.shots); return `<tr${h === cur ? ' class="on"' : ''}><td>${h.time.toLocaleTimeString()}</td><td>${esc(h.label)}</td><td>${S.shots.toLocaleString()}</td><td>${fmtPct(S.fails / S.shots)}</td><td>${fmtPct(e.e, 3)}</td><td>${S.mTot !== undefined ? (S.mTot / S.shots).toFixed(2) : '—'}</td><td><button data-show="${h.id}">Show</button></td></tr>`; }).join('');
    return panel('res-hist', 'Runs this session', '', `<div class="tw"><table class="simple"><tr><th>Time</th><th>Settings</th><th>Shots</th><th>Logical error</th><th>ε per round</th><th>Wrong readouts / shot</th><th></th></tr>${rows}</table></div>
      <div class="row"><button id="res-hcsv">Download all runs (CSV)</button><span class="note">Kept until the page is reloaded.</span></div>`);
  }
  function download(name, text) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' })); a.download = name; a.click(); URL.revokeObjectURL(a.href);
  }

  // ---------------- render ----------------
  function render() {
    const keepSweep = $('res-sweepbox') ? $('res-sweepbox').innerHTML : '';
    const sp = $('res-sp') ? $('res-sp').value : 'tc', sv = $('res-sv') ? $('res-sv').value : '';
    let h = `<div class="panel res-top"><div class="row" style="margin:0;flex-wrap:wrap"><button id="res-run" class="primary">Run 20,000 shots with the Lab settings</button>
      <span class="note" id="res-runmsg">${cur ? `Showing: <b>${esc(cur.label)}</b> · ${cur.S.shots.toLocaleString()} shots · ${cur.time.toLocaleTimeString()}` : 'No results yet: press Run here or in the Lab tab.'}</span></div></div>`;
    if (cur) {
      const S = cur.S;
      h += tiles(S) + secLogical(S) + secDetection(S) + secCorr(S) + secSources(S) + secDecoder(S) + secLatency(S);
    }
    h += secSweep() + secHistory();
    root.innerHTML = `<div class="viz">${h}</div>`;
    // controls
    $('res-run').onclick = () => runLab(20000);
    if ($('res-budget')) $('res-budget').onclick = runBudget;
    $('res-sp').value = sp; $('res-sv').value = sv || PARAMS[sp].vals;
    $('res-sp').onchange = () => { $('res-sv').value = PARAMS[$('res-sp').value].vals; };
    $('res-srun').onclick = runSweep; $('res-sstop').onclick = () => { stopFlag = true; SLAB.stopRun(); };
    $('res-srun').disabled = busy; $('res-sstop').disabled = !busy;
    if (keepSweep && sweep) drawSweep();
    root.querySelectorAll('[data-show]').forEach(b => b.onclick = () => { cur = history.find(x => x.id === +b.dataset.show); render(); });
    if ($('res-hcsv')) $('res-hcsv').onclick = () => download('surface_lab_runs.csv', [['time', 'settings', 'from', 'shots', 'failures', 'logical_error_8_rounds', 'eps_per_round', 'wrong_readouts_per_shot', 'drift_z_per_shot', 'gate_z_per_shot', 'idle_z_per_shot', 'hook_z_per_shot'].join(','), ...history.map(h => { const S = h.S, e = epsOf(S.fails, S.shots), s = S.src || {}; return [h.time.toISOString(), `"${h.label}"`, h.from, S.shots, S.fails, S.fails / S.shots, e.e, S.mTot !== undefined ? S.mTot / S.shots : '', ...['drift', 'gate', 'idle', 'hook'].map(k => s[k] !== undefined ? s[k] / S.shots : '')].join(','); })].join('\n'));
  }
  // the compare selector re-renders only its own panel
  root.addEventListener('change', e => { if (e.target && e.target.id === 'res-cmp' && cur) { const v = e.target.value; const box = $('res-logical'); box.outerHTML = secLogical(cur.S); $('res-cmp').value = v; } });

  async function runBudget() {
    if (busy || !cur) return;
    const orig = SLAB.getInputs(), n = Math.max(500, Math.min(20000, Math.round(+$('res-bn').value || 5000)));
    const cases = [
      { key: 'all', label: 'everything on', f: o => o },
      { key: 'drift', label: 'without drift', f: o => { o.noisy = []; o.ancdrift = false; } },
      { key: 'gate', label: 'without gate errors', f: o => { o.p2 = 0; o.p1 = 0; } },
      { key: 'idle', label: 'without idle dephasing', f: o => { o.T2_us = 0; } },
      { key: 'hook', label: 'without hook errors', f: o => { o.hook = false; } },
      { key: 'readout', label: 'without readout errors', f: o => { o.pm = 0; } }
    ];
    busy = true; stopFlag = false; $('res-budget').disabled = true;
    const out = [];
    for (let i = 0; i < cases.length; i++) {
      const inp = JSON.parse(JSON.stringify(orig)); cases[i].f(inp);
      const sum = await runOnce(inp, n, done => { $('res-bmsg').textContent = `Case ${i + 1} of ${cases.length} (${cases[i].label}): ${done.toLocaleString()} / ${n.toLocaleString()} shots…`; });
      if (!sum) break;
      out.push({ key: cases[i].key, label: cases[i].label, fails: sum.fails, shots: sum.shots });
    }
    SLAB.setInputs(orig);
    busy = false;
    if (out.length === cases.length) { cur.budget = out; $('res-budgetbox').innerHTML = budgetChart(out); $('res-bmsg').textContent = `Done (${n.toLocaleString()} shots per case). Your Lab settings are back as they were.`; }
    else $('res-bmsg').textContent = 'Stopped.';
    $('res-budget').disabled = false;
  }

  // Run the Lab's settings (the Lab's own Run button, so the Lab tab shows the same run).
  function runLab(n) {
    if (busy) return;
    $('sl-n').value = n; $('sl-run').click();
    const msg = $('res-runmsg'), poll = setInterval(() => { const t = $('sl-stats').innerText; if (/Running/.test(t)) msg.textContent = t.trim(); else clearInterval(poll); }, 300);
  }
  // Opening the tab with nothing to show runs a first batch, so the figures appear straight away.
  const tabBtn = document.getElementById('tabbtn-results');
  if (tabBtn) tabBtn.addEventListener('click', () => { if (!cur && !busy && !/Running/.test($('sl-stats').innerText)) { runLab(5000); $('res-runmsg').textContent = 'No run yet, so running 5,000 shots with the Lab settings…'; } });

  // Shared with js/noise.js (the "Noise from detections" tab).
  window.RESCHART = { lineChart, barChart, heatmap, panel, fmtPct, esc, epsOf, se, download };

  let nextId = 1;
  document.addEventListener('slab:stats', e => {
    if (busy) return;                                    // sweeps and budgets do not go into the history
    const d = e.detail;
    cur = { S: d.S, inputs: d.inputs, from: d.from, label: describe(d.inputs), time: new Date(), id: nextId++ };
    history.push(cur);
    render();
  });
  render();
})();

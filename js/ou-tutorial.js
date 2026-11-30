// "OU noise: how it works" tab of surface-lab.html. Pictures only, no formulas.
// Everything is driven by the Lab tab's inputs and the shot currently shown there:
//   storyboard: one column per round (noise → twist → chance → outcome)
//   1. memory (τc)   2. strength (f)   3. envelope   4. twist building up between checks   5. twist → error
(() => {
  const $ = SIM.$, C = n => SIM.color(n), NR = 8;
  const FONT = () => getComputedStyle(document.body).fontFamily;
  let st = null, pref = null;
  let tI = 0, playing = true, pauseUntil = 0, banner = '', probRound = 0, dart = 0, tEnv = 0, last = performance.now();
  let fPhase = 0, fClock = 0, lanes = null;
  let storyR = 0, storyPlaying = true, storyNext = 0, storySel = -1, storyCols = [];
  const M = 600, WNS = 4000, DT = WNS / M;

  // ---------------- helpers ----------------
  function randn() { let u, v, s; do { u = 2 * Math.random() - 1; v = 2 * Math.random() - 1; s = u * u + v * v; } while (s >= 1 || s === 0); return u * Math.sqrt(-2 * Math.log(s) / s); }
  const deg = x => x * 180 / Math.PI;
  const wrap = x => Math.atan2(Math.sin(x), Math.cos(x));
  function prep(cv, h) {
    const d = window.devicePixelRatio || 1, w = cv.clientWidth || 600;
    if (cv.width !== Math.round(w * d) || cv.height !== Math.round(h * d)) { cv.width = Math.round(w * d); cv.height = Math.round(h * d); cv.style.height = h + 'px'; }
    const ctx = cv.getContext('2d'); ctx.setTransform(d, 0, 0, d, 0, 0); ctx.clearRect(0, 0, w, h); ctx.textBaseline = 'middle';
    return { ctx, w, h };
  }
  function text(ctx, s, x, y, o = {}) { ctx.fillStyle = o.c || C('--text'); ctx.textAlign = o.a || 'left'; ctx.font = `${o.w || 400} ${o.s || 12}px ${FONT()}`; ctx.fillText(s, x, y); }
  const twistWords = a => { const d = Math.abs(deg(wrap(a))); return `${d.toFixed(0)}° ${d < 0.5 ? '' : a > 0 ? 'forward' : 'back'}`.trim(); };
  // Top view of the qubit: arrow on a dial. Right = "fine", left = "flipped". Twist is drawn counter-clockwise.
  function dial(ctx, cx, cy, R, ang, o = {}) {
    ctx.fillStyle = C('--surface'); ctx.strokeStyle = o.ring || C('--border-strong'); ctx.lineWidth = o.ringW || 1.5;
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, 2 * Math.PI); ctx.fill(); ctx.stroke();
    ctx.strokeStyle = C('--border'); ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(cx - R, cy); ctx.lineTo(cx + R, cy); ctx.moveTo(cx, cy - R); ctx.lineTo(cx, cy + R); ctx.stroke();
    const a = wrap(ang);
    if (Math.abs(a) > 0.01) {
      ctx.fillStyle = 'rgba(216,90,48,0.22)'; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.arc(cx, cy, R * 0.8, 0, -a, a > 0); ctx.closePath(); ctx.fill();
    }
    ctx.setLineDash([4, 3]); ctx.strokeStyle = C('--gray'); ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + R, cy); ctx.stroke(); ctx.setLineDash([]);
    const x = cx + R * Math.cos(a), y = cy - R * Math.sin(a);
    ctx.strokeStyle = C('--coral'); ctx.lineWidth = o.small ? 2.5 : 3.5; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(x, y); ctx.stroke();
    ctx.fillStyle = C('--coral'); ctx.beginPath(); ctx.arc(x, y, o.small ? 3.5 : 5.5, 0, 2 * Math.PI); ctx.fill();
    if (o.labels !== false) {
      text(ctx, 'fine', cx + R + 6, cy, { s: o.small ? 9.5 : 12, c: C('--teal'), w: 600 });
      text(ctx, 'flipped', cx - R - 6, cy, { a: 'right', s: o.small ? 9.5 : 12, c: C('--coral-dark'), w: 600 });
    }
  }
  const sampleT = r => r * st.p.T + st.p.sTc[st.q];
  const roundStart = r => r ? sampleT(r - 1) : 0;
  const noisy = () => isFinite(st.p.hq[st.q]);
  const noNoiseMsg = (ctx, x, y) => text(ctx, `D${st.q + 1} gets no noise with the current settings. Pick a noisy qubit at the top.`, x, y, { a: 'center', s: 13, c: C('--coral-dark'), w: 600 });

  // ---------------- state ----------------
  function refresh() {
    st = SLAB.current();
    const { p, cur, q } = st, N = p.N;
    pref = new Float64Array(N + 1);
    for (let t = 0; t < N; t++) pref[t + 1] = pref[t] + cur.dw[q * N + t];
    tI = 0; pauseUntil = 0; banner = ''; dart = 0; tEnv = 0; storyR = 0; storyNext = 0; storySel = -1;
    probRound = Math.max(0, cur.flips.findIndex(f => f[q]));
    $('tut-tc').value = p.tc; $('tut-fk').value = Math.min(1000, Math.max(5, Math.round(p.fMHz * 1000)));
    sliderLabels(); initLanes();
  }
  function sliderLabels() {
    const tc = +$('tut-tc').value;
    $('tut-tcv').textContent = tc >= 1000 ? (tc / 1000).toFixed(1) + ' µs' : tc + ' ns';
    $('tut-fkv').textContent = $('tut-fk').value + ' kHz';
    $('tut-speedv').textContent = $('tut-speed').value + ' ns/s';
  }

  // ---------------- storyboard ----------------
  function drawStory(now) {
    const { p, cur, q, L } = st, N = p.N, cv = $('tut-story');
    const w0 = cv.clientWidth || 800, cols = w0 >= 760 ? 8 : 4, rows = NR / cols, ph = 280;
    const { ctx, w } = prep(cv, rows * ph);
    if (!noisy()) { noNoiseMsg(ctx, w / 2, 40); }
    if (storyPlaying && now > storyNext) { storyR = storyR >= NR + 1 ? 0 : storyR + 1; storyNext = now + (storyR >= NR ? 3000 : 1500); }
    let mx = 0; for (let t = 0; t < N; t += 2) mx = Math.max(mx, Math.abs(cur.dw[q * N + t])); mx = mx || 1;
    const colW = (w - 8) / cols; storyCols = [];
    for (let r = 0; r < NR; r++) {
      const c = r % cols, row = Math.floor(r / cols), x0 = 4 + c * colW, y0 = row * ph, cx = x0 + colW / 2;
      storyCols.push({ r, x0, y0, x1: x0 + colW, y1: y0 + ph });
      const shown = r <= storyR || storySel >= 0, active = r === (storySel >= 0 ? storySel : storyR);
      ctx.fillStyle = active ? C('--accent-bg') : C('--surface'); ctx.strokeStyle = active ? C('--accent') : C('--border');
      ctx.lineWidth = active ? 2 : 1; ctx.beginPath(); ctx.roundRect(x0 + 3, y0 + 4, colW - 6, ph - 8, 10); ctx.fill(); ctx.stroke();
      text(ctx, `Round ${r + 1}`, cx, y0 + 20, { a: 'center', s: 13, w: 700, c: active ? C('--accent') : C('--text') });
      if (!shown) { text(ctx, '…', cx, y0 + ph / 2, { a: 'center', s: 22, c: C('--muted') }); continue; }
      // noise during this round
      const a = roundStart(r), b = sampleT(r), px0 = x0 + 12, px1 = x0 + colW - 12, yc = y0 + 66, amp = 26;
      ctx.strokeStyle = C('--border-strong'); ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(px0, yc); ctx.lineTo(px1, yc); ctx.stroke();
      for (let px = px0; px <= px1; px++) {
        const t = Math.min(N - 1, Math.floor(a + (px - px0) / (px1 - px0) * (b - a))), v = cur.dw[q * N + t] / mx;
        ctx.fillStyle = v >= 0 ? 'rgba(216,90,48,0.55)' : 'rgba(47,111,189,0.55)'; ctx.fillRect(px, Math.min(yc, yc - v * amp), 1, Math.abs(v * amp));
      }
      text(ctx, 'noise', px0, y0 + 36, { s: 10, c: C('--muted') });
      // twist at the check
      const d = cur.phases[r][q], P = SIM.pFlip(d), fl = cur.flips[r][q], R = Math.min(32, colW / 2 - 30);
      dial(ctx, cx, y0 + 140, R, d, { small: true, labels: colW > 120, ring: fl ? C('--coral') : null, ringW: fl ? 2.5 : 1.5 });
      text(ctx, `twisted ${twistWords(d)}`, cx, y0 + 186, { a: 'center', s: 11.5, w: 600 });
      // chance
      const bx0 = x0 + 14, bw = colW - 28, by = y0 + 202;
      ctx.fillStyle = C('--teal-bg'); ctx.fillRect(bx0, by, bw, 10);
      ctx.fillStyle = C('--coral'); ctx.fillRect(bx0, by, Math.max(P > 0 ? 2 : 0, bw * P), 10);
      ctx.strokeStyle = C('--border-strong'); ctx.strokeRect(bx0, by, bw, 10);
      text(ctx, `${P < 0.001 && P > 0 ? '< 0.1' : (100 * P).toFixed(P < 0.1 ? 1 : 0)}% chance of error`, cx, y0 + 226, { a: 'center', s: 10.5, c: C('--text2') });
      // outcome
      text(ctx, fl ? 'ERROR' : 'fine ✓', cx, y0 + 248, { a: 'center', s: 14, w: 800, c: fl ? C('--coral-dark') : C('--teal') });
      if (fl) text(ctx, `${L.xOf[q].map(i => L.X[i].name).join(' + ')} light up`, cx, y0 + 266, { a: 'center', s: 10.5, c: C('--coral-dark') });
    }
  }

  // ---------------- 1. memory ----------------
  function initLanes() {
    const tc = st.p.tc;
    lanes = [
      { tc: Math.max(10, Math.round(tc / 20)), label: 'short memory' },
      { tc: +$('tut-tc').value, label: 'your noise' },
      { tc: Math.min(100000, tc * 10), label: 'long memory' }
    ];
    lanes.forEach(fill);
  }
  function fill(l) {
    const a = Math.exp(-DT / l.tc), b = Math.sqrt(1 - a * a);
    l.buf = new Float32Array(M); let x = randn();
    for (let i = 0; i < M; i++) { x = a * x + b * randn(); l.buf[i] = x; }
    l.x = x;
  }
  function stepLanes(k) {
    lanes.forEach(l => {
      const a = Math.exp(-DT / l.tc), b = Math.sqrt(1 - a * a);
      l.buf.copyWithin(0, k);
      for (let i = M - k; i < M; i++) { l.x = a * l.x + b * randn(); l.buf[i] = l.x; }
    });
  }
  const fmtT = t => t >= 1000 ? (t / 1000).toFixed(t % 1000 ? 1 : 0) + ' µs' : t + ' ns';
  function drawTau() {
    const { ctx, w } = prep($('tut-tau'), 300), L0 = 160, R0 = w - 12, lh = 88;
    lanes.forEach((l, i) => {
      const y = 30 + i * lh + lh / 2 - 8, sc = 20;
      ctx.fillStyle = C('--surface'); ctx.fillRect(L0, y - lh / 2 + 6, R0 - L0, lh - 12);
      ctx.strokeStyle = C('--border-strong'); ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(L0, y); ctx.lineTo(R0, y); ctx.stroke();
      // fill above/below the line so "staying on one side" is visible
      for (let k = 0; k < M; k++) {
        const x = L0 + k / (M - 1) * (R0 - L0), v = Math.max(-2.6, Math.min(2.6, l.buf[k]));
        ctx.fillStyle = v >= 0 ? 'rgba(216,90,48,0.25)' : 'rgba(47,111,189,0.25)'; ctx.fillRect(x, Math.min(y, y - v * sc), (R0 - L0) / M + 0.5, Math.abs(v * sc));
      }
      ctx.strokeStyle = C('--coral'); ctx.lineWidth = 1.5; ctx.beginPath();
      for (let k = 0; k < M; k++) { const x = L0 + k / (M - 1) * (R0 - L0), v = Math.max(-2.6, Math.min(2.6, l.buf[k])); k ? ctx.lineTo(x, y - v * sc) : ctx.moveTo(x, y - v * sc); }
      ctx.stroke();
      text(ctx, l.label, 10, y - 18, { s: 13, w: 700, c: i === 1 ? C('--accent') : C('--text') });
      text(ctx, `memory τc = ${fmtT(l.tc)}`, 10, y, { s: 11.5, c: C('--text2') });
      text(ctx, `still remembers ${(100 * Math.exp(-1000 / l.tc)).toFixed(0)}% after 1 µs`, 10, y + 17, { s: 11, c: C('--text2') });
    });
    text(ctx, '← 4 µs of noise, newest on the right →', (L0 + R0) / 2, 14, { a: 'center', s: 11, c: C('--muted') });
  }

  // ---------------- 2. strength ----------------
  function drawF() {
    const { ctx, w, h } = prep($('tut-f'), 240), fk = +$('tut-fk').value;
    const R = Math.min(90, h / 2 - 30), cx = R + 80, cy = h / 2;
    dial(ctx, cx, cy, R, fPhase);
    const turn = 1000 / fk, x0 = cx + R + 90;
    text(ctx, `strength: ${fk} kHz`, x0, 46, { s: 18, w: 700, c: C('--teal') });
    text(ctx, `one full turn every ${turn.toFixed(1)} µs`, x0, 82, { s: 14, w: 600 });
    text(ctx, `a quarter turn (a 50/50 chance of error) after ${(turn / 4).toFixed(2)} µs`, x0, 110, { s: 13 });
    text(ctx, `a half turn (certain error) after ${(turn / 2).toFixed(2)} µs`, x0, 134, { s: 13 });
    text(ctx, `time: ${(fClock / 1000).toFixed(2)} µs    twist: ${twistWords(fPhase)}`, x0, 172, { s: 13, c: C('--text2') });
    text(ctx, '(slowed down: 1 µs of qubit time per second)', x0, 198, { s: 11, c: C('--muted') });
  }

  // ---------------- 3. envelope ----------------
  function drawEnv() {
    const { p, cur, q } = st, N = p.N, { ctx, w } = prep($('tut-env'), 230), L0 = 56, R0 = w - 14, y0 = 176, sc = 120;
    const X = t => L0 + t / N * (R0 - L0), Y = v => y0 - v * sc;
    ctx.strokeStyle = C('--border-strong'); ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(L0, y0); ctx.lineTo(R0, y0); ctx.stroke();
    text(ctx, 'full', L0 - 6, Y(1), { a: 'right', s: 10, c: C('--muted') }); text(ctx, 'off', L0 - 6, Y(0), { a: 'right', s: 10, c: C('--muted') });
    for (let k = 0; k <= 4; k++) text(ctx, (N * k / 4 / 1000).toFixed(1) + ' µs', X(N * k / 4), y0 + 16, { a: 'center', s: 10, c: C('--muted') });
    if (!noisy()) { noNoiseMsg(ctx, (L0 + R0) / 2, 90); return; }
    const h0 = p.hq[q], t0 = p.tn + h0 * p.hop, t1 = Math.min(N, t0 + p.dur), step = Math.max(1, Math.floor(N / 700));
    ctx.fillStyle = 'rgba(242,193,78,0.12)'; ctx.fillRect(X(t0), Y(1.1), X(t1) - X(t0), y0 - Y(1.1));
    ctx.strokeStyle = 'rgba(216,90,48,0.45)'; ctx.lineWidth = 1; ctx.beginPath();
    for (let t = 0; t < N; t += step) { const v = Math.max(-0.4, Math.min(1.4, cur.dw[q * N + t] / p.A / 2.6)); t ? ctx.lineTo(X(t), Y(v)) : ctx.moveTo(X(t), Y(v)); }
    ctx.stroke();
    ctx.strokeStyle = '#d4a017'; ctx.lineWidth = 3; ctx.beginPath();
    for (let t = 0; t < N; t += step) { const v = SLAB.env(p, q, t); t ? ctx.lineTo(X(t), Y(v)) : ctx.moveTo(X(t), Y(v)); }
    ctx.stroke();
    const mark = (t, label) => { ctx.strokeStyle = '#b8860b'; ctx.setLineDash([4, 3]); ctx.beginPath(); ctx.moveTo(X(t), Y(1.1)); ctx.lineTo(X(t), y0); ctx.stroke(); ctx.setLineDash([]); text(ctx, label, X(t) + 4, Y(1.1) + 6, { s: 11.5, w: 600, c: '#b8860b' }); };
    mark(t0, h0 ? `noise arrives (${h0} hop${h0 > 1 ? 's' : ''} away)` : 'noise switches on');
    if (t1 < N) mark(t1, 'switches off');
    if (!p.noDecay && t0 + p.td < t1) { const v = SLAB.env(p, q, t0 + p.td); ctx.fillStyle = '#b8860b'; ctx.beginPath(); ctx.arc(X(t0 + p.td), Y(v), 5, 0, 7); ctx.fill(); text(ctx, 'faded to about a third', X(t0 + p.td) + 8, Y(v) - 12, { s: 11, w: 600, c: '#b8860b' }); }
    if (h0) text(ctx, `weaker here: ${(100 * Math.pow(p.keep, h0)).toFixed(0)}% of the original strength`, R0, Y(1.1) + 6, { a: 'right', s: 11, c: '#b8860b' });
    const tc = Math.floor(tEnv) % N, v = SLAB.env(p, q, tc);
    ctx.fillStyle = C('--text'); ctx.beginPath(); ctx.arc(X(tc), Y(v), 5, 0, 7); ctx.fill();
    text(ctx, `strength now: ${(100 * v).toFixed(0)}%`, R0, 14, { a: 'right', s: 12, w: 600 });
    text(ctx, 'allowed strength', L0, 14, { s: 12, w: 700, c: '#b8860b' }); text(ctx, 'faint: actual noise this shot', L0 + 118, 14, { s: 11, c: C('--text2') });
  }

  // ---------------- 4. twist builds up ----------------
  function stepIntegral(now, dt) {
    const N = st.p.N;
    if (!playing || now < pauseUntil) return;
    if (banner && now >= pauseUntil) banner = '';
    if (tI >= N - 1) { tI = 0; return; }
    const before = tI;
    tI = Math.min(N - 1, tI + dt * +$('tut-speed').value);
    for (let r = 0; r < NR; r++) {
      const s = sampleT(r);
      if (before < s && tI >= s) {
        tI = s; pauseUntil = now + 1800; probRound = r; dart = 0;
        const d = pref[s] - pref[roundStart(r)];
        banner = `Check ${r + 1}! The stabilizer sees a twist of ${twistWords(d)}. Twist resets to zero.`;
        break;
      }
    }
  }
  function drawInt() {
    const { p, cur, q } = st, N = p.N, T = p.T, { ctx, w } = prep($('tut-int'), 300);
    const L0 = 40, R0 = Math.max(L0 + 200, w * 0.64), y0 = 160, sc = 105, t = Math.floor(tI);
    let r = 0; while (r < NR && sampleT(r) <= t) r++;
    const sPrev = roundStart(r), winA = Math.max(0, sPrev - 0.2 * T), winB = Math.min(N, winA + 1.6 * T);
    const X = v => L0 + (v - winA) / (winB - winA) * (R0 - L0);
    let mx = 0; for (let k = 0; k < N; k += 2) mx = Math.max(mx, Math.abs(cur.dw[q * N + k])); mx = mx || 1;
    const Y = v => y0 - v / mx * sc * 0.9;
    for (let px = Math.ceil(X(Math.max(sPrev, winA))); px <= X(Math.min(t, winB)); px++) {
      const tt = Math.floor(winA + (px - L0) / (R0 - L0) * (winB - winA)), v = cur.dw[q * N + Math.min(N - 1, Math.max(0, tt))];
      ctx.fillStyle = v >= 0 ? 'rgba(216,90,48,0.4)' : 'rgba(47,111,189,0.4)';
      ctx.fillRect(px, Math.min(y0, Y(v)), 1, Math.abs(Y(v) - y0));
    }
    ctx.strokeStyle = C('--border-strong'); ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(L0, y0); ctx.lineTo(R0, y0); ctx.stroke();
    ctx.strokeStyle = C('--coral'); ctx.lineWidth = 1.8; ctx.beginPath();
    for (let px = L0; px <= R0; px++) { const tt = Math.floor(winA + (px - L0) / (R0 - L0) * (winB - winA)), v = cur.dw[q * N + Math.min(N - 1, tt)]; px === L0 ? ctx.moveTo(px, Y(v)) : ctx.lineTo(px, Y(v)); }
    ctx.stroke();
    text(ctx, 'pushes forward', L0 + 4, y0 - sc + 6, { s: 10.5, c: C('--coral-dark') }); text(ctx, 'pushes back', L0 + 4, y0 + sc - 6, { s: 10.5, c: C('--accent') });
    for (let k = 0; k < NR; k++) { const s = sampleT(k); if (s < winA || s > winB) continue; ctx.strokeStyle = C('--accent'); ctx.lineWidth = 2; ctx.setLineDash([5, 4]); ctx.beginPath(); ctx.moveTo(X(s), 30); ctx.lineTo(X(s), 280); ctx.stroke(); ctx.setLineDash([]); text(ctx, `check ${k + 1}`, X(s) + 4, 38, { s: 12, w: 700, c: C('--accent') }); }
    ctx.strokeStyle = C('--text'); ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(X(t), 30); ctx.lineTo(X(t), 280); ctx.stroke();
    text(ctx, `now: ${(t / 1000).toFixed(2)} µs`, X(t), 292, { a: 'center', s: 11, w: 600 });
    text(ctx, `noise on D${q + 1}`, L0, 12, { s: 12, w: 700, c: C('--coral') });
    const d = pref[t] - pref[sPrev], R = Math.min(90, (w - R0) / 2 - 40), cx = (R0 + w) / 2 + 6, cy = 140;
    if (R > 30) {
      dial(ctx, cx, cy, R, d);
      text(ctx, `twist so far: ${twistWords(d)}`, cx, cy + R + 30, { a: 'center', s: 14, w: 700, c: C('--accent') });
    }
    if (banner) {
      ctx.font = `700 14px ${FONT()}`; const bw = ctx.measureText(banner).width + 24;
      ctx.fillStyle = C('--accent'); ctx.beginPath(); ctx.roundRect((L0 + R0) / 2 - bw / 2, 52, bw, 30, 8); ctx.fill();
      text(ctx, banner, (L0 + R0) / 2, 67, { a: 'center', s: 14, w: 700, c: C('--surface') });
    }
    if (!noisy()) noNoiseMsg(ctx, (L0 + R0) / 2, 100);
  }

  // ---------------- 5. twist → error ----------------
  const uFor = (r, P, fl) => { const frac = ((r * 0.618034 + st.q * 0.371) % 1) * 0.86 + 0.07; return fl ? P * frac : P + (1 - P) * frac; };
  function drawProb(dt) {
    const { cur, q, L } = st, { ctx, w } = prep($('tut-prob'), 270);
    const r = probRound, d = cur.phases[r][q], P = SIM.pFlip(d), fl = cur.flips[r][q], dw = wrap(d);
    const L0 = 50, R0 = Math.max(L0 + 160, w * 0.45), yB = 214, yT = 44, X = th => L0 + (th + Math.PI) / (2 * Math.PI) * (R0 - L0), Y = v => yB - v * (yB - yT);
    ctx.strokeStyle = C('--border-strong'); ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(L0, yB); ctx.lineTo(R0, yB); ctx.stroke();
    [[-Math.PI, 'half turn back'], [-Math.PI / 2, 'quarter'], [0, 'no twist'], [Math.PI / 2, 'quarter'], [Math.PI, 'half turn']].forEach(([a, l]) => text(ctx, l, X(a), yB + 14, { a: 'center', s: 10, c: C('--muted') }));
    [[0, 'never'], [0.5, '50/50'], [1, 'always']].forEach(([v, l]) => text(ctx, l, L0 - 6, Y(v), { a: 'right', s: 10, c: C('--muted') }));
    ctx.fillStyle = 'rgba(190,24,93,0.08)'; ctx.beginPath(); ctx.moveTo(X(-Math.PI), yB);
    for (let k = 0; k <= 200; k++) { const th = -Math.PI + k / 200 * 2 * Math.PI; ctx.lineTo(X(th), Y(SIM.pFlip(th))); }
    ctx.lineTo(X(Math.PI), yB); ctx.fill();
    ctx.strokeStyle = '#be185d'; ctx.lineWidth = 2.5; ctx.beginPath();
    for (let k = 0; k <= 200; k++) { const th = -Math.PI + k / 200 * 2 * Math.PI; k ? ctx.lineTo(X(th), Y(SIM.pFlip(th))) : ctx.moveTo(X(th), Y(SIM.pFlip(th))); }
    ctx.stroke();
    ctx.setLineDash([4, 3]); ctx.strokeStyle = C('--accent'); ctx.beginPath(); ctx.moveTo(X(dw), yB); ctx.lineTo(X(dw), Y(P)); ctx.lineTo(L0, Y(P)); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = '#be185d'; ctx.beginPath(); ctx.arc(X(dw), Y(P), 6, 0, 7); ctx.fill();
    text(ctx, 'chance of error vs twist', L0, 18, { s: 13, w: 700, c: '#be185d' });
    text(ctx, `twist ${twistWords(d)} → ${(100 * P).toFixed(P < 0.1 ? 1 : 0)}% chance`, X(dw) + (dw > 0 ? -10 : 10), Y(P) - 16, { a: dw > 0 ? 'right' : 'left', s: 12, w: 700 });
    // the dice roll
    const bx0 = R0 + 50, bx1 = w - 24, by = 120, bh = 36, bw = bx1 - bx0;
    if (bw > 140) {
      text(ctx, `Round ${r + 1} of D${q + 1}: roll the dice`, bx0, 22, { s: 13, w: 700 });
      ctx.fillStyle = C('--coral'); ctx.fillRect(bx0, by, Math.max(P > 0 ? 3 : 0, bw * P), bh);
      ctx.fillStyle = C('--teal-bg'); ctx.fillRect(bx0 + Math.max(P > 0 ? 3 : 0, bw * P), by, bw - Math.max(P > 0 ? 3 : 0, bw * P), bh);
      ctx.strokeStyle = C('--border-strong'); ctx.strokeRect(bx0, by, bw, bh);
      text(ctx, 'error', bx0 + 4, by + bh + 13, { s: 11, w: 700, c: C('--coral-dark') });
      text(ctx, 'fine', bx1, by + bh + 13, { a: 'right', s: 11, w: 700, c: C('--teal') });
      const u = uFor(r, P, fl), ux = bx0 + u * bw, k = Math.min(1, dart), dy = 50 + k * (by - 4 - 50);
      ctx.fillStyle = C('--text'); ctx.beginPath(); ctx.moveTo(ux, dy + 4); ctx.lineTo(ux - 8, dy - 12); ctx.lineTo(ux + 8, dy - 12); ctx.closePath(); ctx.fill();
      if (k >= 1) {
        const xs = L.xOf[q].map(i => L.X[i].name).join(' and ');
        text(ctx, fl ? `Error! D${q + 1} is flipped` : `Fine: the check wipes the twist away`, bx0, by + bh + 42, { s: 15, w: 800, c: fl ? C('--coral-dark') : C('--teal') });
        text(ctx, fl ? `${xs} light up, the decoder will fix it` : `D${q + 1} starts the next round untwisted`, bx0, by + bh + 64, { s: 12.5, c: C('--text2') });
      }
      text(ctx, '(the arrow lands where this shot\'s dice roll actually fell)', bx0, 258, { s: 10, c: C('--muted') });
    }
    dart += dt * 0.9;
  }

  // ---------------- controls & loop ----------------
  $('tut-tc').oninput = () => { sliderLabels(); if (lanes) { lanes[1].tc = +$('tut-tc').value; lanes[1].label = 'try this memory'; fill(lanes[1]); } };
  $('tut-fk').oninput = () => { sliderLabels(); fPhase = 0; fClock = 0; };
  $('tut-speed').oninput = sliderLabels;
  $('tut-play').onclick = () => { playing = !playing; $('tut-play').textContent = playing ? 'Pause' : 'Play'; };
  $('tut-restart').onclick = () => { tI = 0; banner = ''; pauseUntil = 0; playing = true; $('tut-play').textContent = 'Pause'; };
  $('tut-rprev').onclick = () => { probRound = (probRound + NR - 1) % NR; dart = 0; };
  $('tut-rnext').onclick = () => { probRound = (probRound + 1) % NR; dart = 0; };
  $('tut-splay').onclick = () => { storyPlaying = !storyPlaying; $('tut-splay').textContent = storyPlaying ? 'Pause' : 'Play'; };
  $('tut-sreplay').onclick = () => { storySel = -1; storyR = 0; storyNext = performance.now() + 1500; storyPlaying = true; $('tut-splay').textContent = 'Pause'; probRound = 0; dart = 0; };
  $('tut-story').addEventListener('click', e => {
    const rc = $('tut-story').getBoundingClientRect(), x = e.clientX - rc.left, y = e.clientY - rc.top;
    const col = storyCols.find(c => x >= c.x0 && x < c.x1 && y >= c.y0 && y < c.y1);
    if (!col) return;
    storySel = col.r; storyPlaying = false; $('tut-splay').textContent = 'Play';
    probRound = col.r; dart = 0;
    tI = roundStart(col.r); banner = ''; pauseUntil = 0; playing = true; $('tut-play').textContent = 'Pause';
  });
  $('tut-story').style.cursor = 'pointer';
  document.addEventListener('slab:shot', refresh);

  function frame(ts) {
    const dt = Math.min(0.1, (ts - last) / 1000); last = ts;
    if (st && !$('tab-ou').hidden) {
      drawStory(ts);
      stepLanes(2); drawTau();
      fPhase += 2 * Math.PI * +$('tut-fk').value * 1e-6 * 1000 * dt; fClock += 1000 * dt; drawF();
      tEnv += dt * st.p.N / 8; drawEnv();
      stepIntegral(ts, dt); drawInt();
      drawProb(dt);
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();

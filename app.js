// The editor: state, playback, drawing, mouse/keys, open and save.
const $ = id => document.getElementById(id), cv = $('cv'), cx = cv.getContext('2d'), ov = $('ov'), ox = ov.getContext('2d');
const COL = ['#40dc8b', '#ff6075', '#ffda50', '#509cff', '#ff9848'], DARK = ['#176a2e', '#8b1a19', '#a07a05', '#1a4b94', '#9c4a08'], OPEN = '#b05be0';
const NAMES = ['green', 'red', 'yellow', 'blue', 'orange'];
let S = null, M = null, an = null, song = null, buf = null, extras = [], ini = null, audioAsIs = false;
let diff = 'Expert', tool = 'draw', now = 0, zoom = 250, sel = new Set(), undo = [], redo = [], clip = null, groups = [], isDemo = false, waves = null;
const settings = { follow: { melody: true, guitar: true, drums: true } };

// ---------- state ----------
const cur = () => S.d[diff], snapStep = () => +$('snap').value ? S.res * 4 / +$('snap').value : 1, snapTo = t => Math.max(0, Math.round(t / snapStep()) * snapStep()) | 0;
// taps: blank marks (f is 9) that wait for the player to choose a fret or a pattern
const marksOf = D => D.m || (D.m = []), marks = () => marksOf(cur());
const len = () => S.pad + (buf ? buf.duration : 60);
const frozen = () => JSON.stringify({ pad: S.pad, tempo: S.tempo, ts: S.ts, events: S.events, charts: S.charts, v: S.v, raw: S.raw, hw: S.hw || null, wham: S.wham || null, gtr: S.gtr == null ? null : S.gtr });
function remember(before) { undo.push(before || frozen()); if (undo.length > 80) undo.shift(); redo = []; }
function change(fn, mapping = false) { const b = frozen(); fn(); remember(b); refresh(mapping); }
function travel(from, to) { if (!from.length) return; to.push(frozen()); const sec = now - S.pad; Object.assign(S, JSON.parse(from.pop())); sel.clear(); refresh(); seek(sec + S.pad); }
// Keep chart data synchronous. Batch secondary panels and the overview during input.
let panelTimer = 0;
function updatePanels() {
  clearTimeout(panelTimer);
  panelTimer = 0;
  ui();
  drawOverview();
  drawPlayhead();
}
function mappingChanged() {
  keep();
  $('undo').disabled = !undo.length;
  $('redo').disabled = !redo.length;
  if (!panelTimer) panelTimer = setTimeout(updatePanels, src ? 120 : 35);
  if (!src) draw();
}
function refresh(mapping = false) {
  checkIdeas();
  M = new TempoMap(S.tempo, S.res); const D = cur();
  sortNotes(D.n); for (let i = D.n.length - 1; i > 0; i--) { const a = D.n[i], b = D.n[i - 1]; if (a.t === b.t && a.f === b.f) { const gone = sel.has(b) && !sel.has(a) ? a : b, kept = gone === a ? b : a; kept.l = Math.max(a.l, b.l); D.n.splice(D.n.indexOf(gone), 1); sel.delete(gone); } }
  { const m = new Map(); for (const k of marks()) { const o = m.get(k.t); if (o) { o.l = Math.max(o.l, k.l); if (sel.delete(k)) sel.add(o); } else m.set(k.t, k); } D.m = [...m.values()].sort((a, b) => a.t - b.t); }
  groups = groupsOf(D.n); let p = null; const near = Math.floor(65 * S.res / 192);
  for (const g of groups) { g.s = M.sec(g.t); const natural = p && g.n.length === 1 && g.t - p.t <= near && !(p.n.length === 1 && p.n[0].f === g.n[0].f); const h = g.n.some(n => n.h); g.kind = g.n.some(n => n.p) ? 2 : (natural ? !h : h) ? 1 : 0; for (const n of g.n) if (n._ !== undefined) delete n._; p = g; }
  if (mapping === true) return mappingChanged();
  clearTimeout(panelTimer);
  panelTimer = 0;
  ui(); drawOverview(); keep(); draw();
}
function ui() {
  if (!S) return;
  $('selection').hidden = !sel.size;
  $('noteProperties').hidden = !sel.size;
  $('activeDiff').textContent = diff;
  $('practice').hidden = !isDemo;
  $('stats').replaceChildren(...[
    [groups.length, 'Notes / chords'],
    [cur().n.filter(n => n.l).length, 'Held'],
    [cur().sp.length, 'Star power']
  ].map(([value, label]) => {
    const stat = document.createElement('span');
    const n = document.createElement('strong');
    n.textContent = value;
    stat.append(n, label);
    return stat;
  }));
  $('count').textContent = cur().n.length ? `${groups.length} notes and chords, ${cur().n.filter(n => n.l).length} held, ${cur().sp.length} star power` : 'No notes yet';
  document.querySelectorAll('#diffs button').forEach(b => b.setAttribute('aria-selected', b.dataset.d === diff)); document.querySelectorAll('#tools button').forEach(b => b.setAttribute('aria-pressed', b.dataset.tool === tool)); $('bars').setAttribute('aria-pressed', tool === 'bar'); $('bars').textContent = tool === 'bar' ? 'Done with bars' : 'Add white bars'; document.querySelectorAll('#follow button').forEach(b => b.setAttribute('aria-pressed', settings.follow[b.dataset.f]));
  $('undo').disabled = !undo.length; $('redo').disabled = !redo.length; for (const i of ['del', 'force', 'tap', 'star']) $(i).disabled = !sel.size; $('derive').disabled = !S.d.Expert.n.length; $('easierB').disabled = groupsOf(cur().n).length <= 8; $('harderB').disabled = !cur().n.length; $('levelReset').disabled = !S.charts[S.v].was; $('levelT').textContent = `Changes ${diff} only. The other difficulties stay as they are.`; $('auto').disabled = !an;
  tapUi(); $('selT').textContent = sel.size ? sel.size === 1 ? '1 selected. Drag to move it, or pull the end of a held note.' : `${sel.size} selected. Hold Shift and drag to move them together. A plain click picks just one.` : { draw: 'Press a lane to add a note. Drag up to hold it.', select: 'Drag a box around notes, or click one.', erase: 'Click or sweep over notes to remove them.', bar: 'Tap the board to add a white bar. Drag up to hold it, drag a bar to move it, double-tap to delete it.' }[tool];
  $('tempoT').textContent = S.tempo.length > 1 ? `Live tempo: ${S.tempo.length} small changes follow the band. Typing a BPM replaces them.` : 'One steady tempo for the whole song.';
  if (document.activeElement !== $('bpm')) $('bpm').value = M.bpm(M.tick(now)); for (const i of ['title', 'artist']) if (document.activeElement !== $(i)) $(i).value = S[i];
}
let toastT; const say = (m, ms = 4500) => { $('toast').textContent = m; $('toast').hidden = false; clearTimeout(toastT); toastT = setTimeout(() => $('toast').hidden = true, ms); };
const busy = (m, p) => { $('busy').hidden = m == null; if (m != null) { $('busyT').textContent = m; $('busyP').value = p || 0; } };

// ---------- playback ----------
let ac = null, src = null, gS, gC, t0 = 0, s0 = 0, rate = 1, nextG = 0, markTo = 0, clickBuf;
function audio() { if (!ac) { try { navigator.audioSession.type = 'playback'; } catch { } /* iPad: play even with the mute switch on */ ac = new AudioContext(); gS = ac.createGain(); gC = ac.createGain(); gS.connect(ac.destination); gC.connect(ac.destination); clickBuf = ac.createBuffer(1, 1800, 44100); const d = clickBuf.getChannelData(0); for (let i = 0; i < 1800; i++) d[i] = Math.sin(i * 0.26) * Math.exp(-i / 260) * 0.9; levels(); } return ac; }
// iPhones and iPads: sound only unlocks inside a finished tap, the silent switch mutes it unless a normal audio player is also running,
// and after a call or a trip to another app the old audio engine can stay dead.
const touch = navigator.maxTouchPoints > 0; let quiet = null, stale = true;
function hush(on) {
  if (!touch) return; if (!on) { if (quiet) quiet.pause(); return; }
  if (!quiet) { const n = 4000, b = new DataView(new ArrayBuffer(44 + n * 2)), w = (o, t) => [...t].forEach((c, i) => b.setUint8(o + i, c.charCodeAt(0))); w(0, 'RIFF'); b.setUint32(4, 36 + n * 2, true); w(8, 'WAVEfmt '); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true); b.setUint32(24, 8000, true); b.setUint32(28, 16000, true); b.setUint16(32, 2, true); b.setUint16(34, 16, true); w(36, 'data'); b.setUint32(40, n * 2, true); quiet = new Audio(URL.createObjectURL(new Blob([b.buffer], { type: 'audio/wav' }))); quiet.loop = true; quiet.setAttribute('playsinline', ''); }
  if (quiet.paused) quiet.play().catch(() => { });
}
let wants = false; // someone pressed play and is waiting for sound
function wake() { if (!touch) return; audio(); if (ac.state !== 'running') ac.resume().catch(() => { }); if (wants || src || cal) hush(true); }
for (const e of ['touchend', 'click']) document.addEventListener(e, wake, true);
document.addEventListener('visibilitychange', () => { if (document.hidden) { stale = true; if (touch) { stop(); hush(false); } } });
const nap = ms => new Promise(r => setTimeout(r, ms));
async function ready() {
  audio(); wants = true; hush(true);
  try {
    const go = async () => { ac.resume().catch(() => { }); for (let i = 0; i < 60 && ac.state !== 'running'; i++) await nap(20); return ac.state === 'running'; };
    if (ac.state !== 'running' && !await go()) { say('Your device is holding the sound back. Press Play once more.'); return false; }
    if (touch && stale) { const t = ac.currentTime; await nap(150); if (ac.currentTime === t) { try { ac.close(); } catch { } ac = null; audio(); if (!await go()) { say('The sound had to restart. Press Play once more.'); return false; } } stale = false; }
    return true;
  } finally { wants = false; }
}
function levels() { if (gS) { gS.gain.value = ($('vol').value / 100) ** 1.6; gC.gain.value = ($('clap').value / 100) ** 1.6; } }
let lag = 0; try { lag = clampLag(+localStorage.getItem('fret-lag') || 0); } catch { } // extra delay of this device's headphones, in seconds
function clampLag(x) { return Math.max(-.15, Math.min(.6, x)); }
// DOM events can wait in the queue. Compensate for that wait in audio time.
function inputTime(event) {
  const age = event ? performance.now() - event.timeStamp : 0;
  return Math.max(s0, heard() - (age > 0 && age < 500 ? age * rate / 1000 : 0));
}
let playbackFrame = 0;
// Phones report the audio position in coarse steps (up to about 0.1 s), which makes the board stutter.
// Run on the smooth system clock instead, and keep pulling it gently back to the average audio position.
let glideOff = 0, glideN = 0, glideAt = 0, glideLast = 0;
function audioNow() {
  const p = performance.now() / 1000, raw = ac.currentTime - (ac.outputLatency || 0), off = raw - p;
  if (!glideN || Math.abs(off - glideOff) > .25) { glideOff = off; glideN = 1; glideLast = -1e9; }
  else if (p > glideAt) { const dt = Math.min(.1, p - glideAt); glideN += dt; glideOff += (off - glideOff) * dt / Math.min(1.5, glideN - 1 + .15); }
  glideAt = p; return glideLast = Math.max(glideLast, p + glideOff);
}
const heard = () => s0 + Math.max(0, audioNow() - t0 - lag) * rate;
async function play() {
  if (!buf || src || wants) return; if (!await ready()) { hush(false); return; } if (src || !buf) return; if (now >= len() - 0.05) now = 0; rate = +$('speed').value; src = ac.createBufferSource(); src.buffer = buf; src.playbackRate.value = rate; src.connect(gS);
  glideN = 0; t0 = ac.currentTime + 0.06; s0 = now; const o = now - S.pad; if (o < 0) src.start(t0 - o / rate); else src.start(t0, o);
  for (const g of groups) g.fresh = false;
  nextG = groups.findIndex(g => g.s >= now - 0.002); if (nextG < 0) nextG = groups.length; markTo = now - 0.002; pass = []; $('play').textContent = 'Pause'; tapUi(); if (window.whamStart) whamStart(); loop();
}
function stop() { if (!src) return; if (window.whamStop) whamStop(); cancelAnimationFrame(playbackFrame); hush(false); now = Math.min(len(), heard()); try { src.stop(); } catch { } src = null; looping = false; $('play').textContent = 'Play'; for (const k in liveKeys) endLive(k); for (const k in tapping) endTap(k); const got = pass.filter(k => marks().includes(k)); pass = []; if (got.length) sel = new Set(got); ui(); draw(); }
function seek(s) { const on = !!src; if (on) stop(); now = Math.max(0, Math.min(len(), s)); if (on) play(); else { if (M && document.activeElement !== $('bpm')) $('bpm').value = M.bpm(M.tick(now)); draw(); } }
function loop() {
  if (!src) return; now = heard(); const at = s0 + (ac.currentTime - t0) * rate; if (window.whamTick) whamTick(at);
  for (; nextG < groups.length && groups[nextG].s < at + 0.12 * rate; nextG++) { const g = groups[nextG]; if (g.s < at - 0.03 || g.fresh) continue; const c = ac.createBufferSource(); c.buffer = clickBuf; c.playbackRate.value = g.n.length > 1 ? 0.8 : 1; c.connect(gC); c.start(Math.max(ac.currentTime, t0 + (g.s - s0) / rate)); }
  { const to = at + 0.12 * rate; for (const k of marks()) { const s = M.sec(k.t); if (s < markTo || s >= to) continue; const c = ac.createBufferSource(); c.buffer = clickBuf; c.playbackRate.value = 1.5; c.connect(gC); c.start(Math.max(ac.currentTime, t0 + (s - s0) / rate)); } markTo = Math.max(markTo, to); }
  for (const k in liveKeys) growLive(k); for (const k in tapping) growTap(k); if (looping && area && now >= M.sec(area.z)) { stop(); now = M.sec(area.a); looping = true; play(); return; } if (now >= len()) return stop(); draw(); playbackFrame = requestAnimationFrame(loop);
}

// ---------- drawing ----------
let W = 0, H = 0, geo = {};
const yOf = s => geo.line - (s - now) * zoom, secAt = y => now + (geo.line - y) / zoom;
function size() { const d = Math.min(2, devicePixelRatio || 1); for (const [c, x] of [[cv, cx], [ov, ox]]) { const r = c.getBoundingClientRect(); c.width = Math.round(r.width * d); c.height = Math.round(r.height * d); x.setTransform(d, 0, 0, d, 0, 0); } W = cv.clientWidth; H = cv.clientHeight;
  const pad = Math.max(74, Math.min(180, W * 0.19)), guide = Math.min(190, W * (W < 520 ? 0.2 : 0.25)), hw = Math.min(460, W - guide - pad - 44), x = Math.round(guide + Math.max(6, (W - guide - pad - 34 - hw) / 2)); $('pad').style.width = pad - 16 + 'px'; $('bars').style.width = pad - 16 + 'px'; $('wham').style.width = pad - 16 + 'px'; geo = { guide, x, w: hw, lane: hw / 5, right: W - pad, line: H - Math.max(70, H * 0.16) }; placeGuides(); if (S) { drawOverview(); draw(); } }
function round(c, x, y, w, h, r) { c.beginPath(); c.roundRect(x, y, w, h, r); }
let draw = function () {
  if (!S || !M || !W) return; const { x, w, lane, line, guide } = geo, c = cx, lo = secAt(H + 30), hi = secAt(-30), tLo = Math.max(0, M.tick(lo)), tHi = M.tick(hi);
  c.clearRect(0, 0, W, H); c.textBaseline = 'middle';
  // Alternate lane shades and draw separators at the actual hit boundaries.
  for (let i = 0; i < 5; i++) {
    c.fillStyle = i % 2 ? '#191e29' : '#1e2430';
    c.fillRect(x + i * lane, 0, lane, H);
    c.fillStyle = '#383f50';
    c.fillRect(x + i * lane, 0, 1, H);
  }
  c.fillStyle = '#383f50';
  c.fillRect(x + w, 0, 1, H);
  if (typeof drawHighway === 'function') { drawHighway(c, x, w); if (hwBoard.el) { c.fillStyle = 'rgba(255,255,255,.28)'; for (let i = 0; i <= 5; i++) c.fillRect(x + i * lane, 0, 1, H); } }
  for (const s of solosNow()) { const a = Math.min(H + 5, yOf(M.sec(s.t))), b = Math.max(-5, yOf(M.sec(s.t + s.l))); if (a < 0 || b > H) continue; c.fillStyle = 'rgba(255,122,214,.09)'; c.fillRect(x, b, w, a - b); c.fillStyle = '#ff8fd8'; c.fillRect(x - 5, b, 3, a - b); c.fillRect(x + w + 2, b, 3, a - b); c.font = '700 15px "Segoe UI",sans-serif'; c.textAlign = 'left'; c.fillText('SOLO', x + w + 9, Math.max(b + 18, Math.min(a - 6, H * .3))); }
  for (const s of cur().sp) { const a = yOf(M.sec(s.t)), b = yOf(M.sec(s.t + s.l)); if (a < -20 || b > H + 20) continue; c.fillStyle = 'rgba(120,215,255,.11)'; c.fillRect(x, b - 9, w, a - b + 18); c.fillStyle = '#9fe3ff'; c.fillRect(x, b - 9, 4, a - b + 18); c.fillRect(x + w - 4, b - 9, 4, a - b + 18); }
  if (area) { const a = Math.min(H, yOf(M.sec(area.a))), b = Math.max(0, yOf(M.sec(area.z))); if (a > 0 && b < H) { c.fillStyle = 'rgba(113,239,207,.09)'; c.fillRect(x, b, w, a - b); c.fillStyle = '#71efcf'; for (const y of [yOf(M.sec(area.a)), yOf(M.sec(area.z))]) c.fillRect(x - 6, y - 1, w + 12, 2); } }
  // frets: bars, beats, snap lines
  const res = S.res, st = snapStep() > 1 && zoom * M.sec(snapStep()) > 11 ? snapStep() : res; let bar = 1;
  for (let i = 0; i < S.ts.length; i++) { const a = S.ts[i], z = S.ts[i + 1] ? S.ts[i + 1].t : Infinity, beat = res * 4 / (a.d || 4), B = beat * a.n; if (a.t > tHi) break;
    if (z > tLo) { const from = a.t + Math.max(0, Math.floor((tLo - a.t) / B)) * B; for (let k = 0, t = from; t <= tHi && t < z; k++, t = from + k * st) { const y = yOf(M.sec(t)), q = (t - a.t) % B === 0, b = (t - a.t) % beat === 0; c.fillStyle = q ? '#8793a9' : b ? 'rgba(190,207,235,.42)' : 'rgba(190,207,235,.11)'; c.fillRect(x, y - (q ? 1.5 : .5), w, q ? 3 : 1);
      if (q) { c.fillStyle = '#acb6ca'; c.font = '600 13px "Segoe UI",sans-serif'; c.textAlign = 'left'; c.fillText(bar + Math.round((t - a.t) / B), x + w + 9, y); } } }
    bar += Math.round((Math.min(z, 1e9) - a.t) / B); }
  c.fillStyle = 'rgba(175,191,215,.15)'; for (let i = 0; i < 5; i++) c.fillRect(x + (i + .5) * lane - .75, 0, 1.5, H);
  drawGuide(lo, hi);
  for (const e of S.events) if (e.x.startsWith('section ') && e.t >= tLo - res && e.t <= tHi) { const y = yOf(M.sec(e.t)); c.font = '700 17px "Segoe UI",sans-serif'; c.textAlign = 'left'; const n = e.x.slice(8), tw = c.measureText(n).width, bx = Math.min(x + w + 34, geo.right - tw - 10); c.fillStyle = '#ffd23c'; round(c, bx - 7, y - 12, tw + 14, 24, 5); c.fill(); c.fillStyle = '#2a0c0e'; c.fillText(n, bx, y + 1); }
  // strike line
  c.fillStyle = 'rgba(6,9,16,.55)'; c.fillRect(x, line - 13, w, 26); c.fillStyle = '#ffd23c'; c.fillRect(x - 8, line - 1.5, w + 16, 3);
  const lit = new Set(); for (const g of groups) { if (g.s > now + .01) break; if (g.s > now - .09 || g.n.some(n => n.l && M.sec(n.t + n.l) > now)) for (const n of g.n) if (g.s > now - .09 || M.sec(n.t + n.l) > now) lit.add(n.f); }
  for (let i = 0; i < 5; i++) { const px = x + (i + .5) * lane; c.lineWidth = 4; c.strokeStyle = COL[i]; c.fillStyle = src && (lit.has(i) || lit.has(7)) ? COL[i] : '#0b0e15'; round(c, px - lane * .36, line - 11, lane * .72, 22, 11); c.fill(); c.stroke(); }
  // held tails first, then heads
  const vis = groups.filter(g => g.s <= hi && (g.s >= lo || g.n.some(n => n.l && g.t + n.l >= tLo)));
  for (const g of vis) for (const n of g.n) if (n.l) { const a = yOf(g.s), b = yOf(M.sec(n.t + n.l)), on = sel.has(n); c.fillStyle = n.f === 7 ? OPEN : COL[n.f]; const px = n.f === 7 ? x + w / 2 : x + (n.f + .5) * lane, tw = n.f === 7 ? w * .5 : 13; c.globalAlpha = n.f === 7 ? .45 : .92; if (!(src && g.s <= now + .02 && b < line && window.whamTail && whamTail(c, px, tw, a, b))) { round(c, px - tw / 2, b, tw, a - b, 5); c.fill(); } c.globalAlpha = 1; c.fillStyle = on ? '#fff' : 'rgba(255,255,255,.75)'; round(c, px - 11, b - 2.5, 22, 5, 2.5); c.fill(); }
  if (H - line > 50) {
    c.font = '600 12px "Segoe UI",sans-serif';
    c.textAlign = 'center';
    for (let i = 0; i < 5; i++) {
      c.fillStyle = COL[i];
      c.fillText(i + 1, x + (i + .5) * lane, line + 34);
    }
  }
  for (const k of marks()) { if (k.t > tHi || k.t + k.l < tLo) continue; const y = yOf(M.sec(k.t)), on = sel.has(k); if (k.l) { const b = yOf(M.sec(k.t + k.l)); c.fillStyle = on ? 'rgba(255,210,60,.38)' : 'rgba(246,237,226,.28)'; round(c, x + w * .3, b, w * .4, y - b, 6); c.fill(); } c.fillStyle = 'rgba(6,9,16,.6)'; round(c, x + 3, y - 7, w - 6, 16, 8); c.fill(); c.fillStyle = on ? '#ffd23c' : '#e4eafa'; round(c, x + 5, y - 5, w - 10, 10, 5); c.fill(); }
  for (const g of vis) for (const n of g.n) head(c, n.f, yOf(g.s), g.kind, sel.has(n), 1);
  if (ghost && !src && tool === 'bar' && !drag) { c.fillStyle = 'rgba(246,237,226,.4)'; round(c, x + 5, yOf(M.sec(ghost.t)) - 5, w - 10, 10, 5); c.fill(); }
  if (ghost && !src && tool === 'draw' && !drag) head(c, ghost.f, yOf(M.sec(ghost.t)), 0, false, .4);
  if (drag && drag.kind === 'box') { c.strokeStyle = '#ffd23c'; c.lineWidth = 1.5; c.fillStyle = 'rgba(255,210,60,.12)'; const y1 = yOf(drag.s1), y2 = yOf(drag.s2), a = Math.min(drag.x1, drag.x2), b = Math.min(y1, y2); c.fillRect(a, b, Math.abs(drag.x2 - drag.x1), Math.abs(y2 - y1)); c.strokeRect(a, b, Math.abs(drag.x2 - drag.x1), Math.abs(y2 - y1)); }
  const f = s => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`; const label = f(Math.floor(now * 10) / 10) + ' / ' + f(len()).split('.')[0]; if ($('time').textContent !== label) $('time').textContent = label;
}
function head(c, f, y, kind, on, al) {
  const { x, w, lane } = geo; c.globalAlpha = al;
  if (f === 7) { c.fillStyle = OPEN; round(c, x + 4, y - 6, w - 8, 12, 6); c.fill(); if (kind) { c.fillStyle = '#fff'; round(c, x + 14, y - 2, w - 28, 4, 2); c.fill(); } if (on) { c.strokeStyle = '#fff'; c.lineWidth = 3; round(c, x + 2, y - 8, w - 4, 16, 8); c.stroke(); } c.globalAlpha = 1; return; }
  const px = x + (f + .5) * lane, r = lane * .38; c.fillStyle = 'rgba(15,5,3,.5)'; round(c, px - r, y - 8, r * 2, 21, 10); c.fill(); c.fillStyle = DARK[f]; round(c, px - r, y - 10, r * 2, 21, 10); c.fill(); c.fillStyle = COL[f]; round(c, px - r, y - 11, r * 2, 17, 8.5); c.fill();
  c.fillStyle = kind === 2 ? '#0b0e15' : '#fff'; const q = r * (kind ? .68 : .36); round(c, px - q, y - 7.5, q * 2, 9, 4.5); c.fill(); if (!kind) { c.fillStyle = 'rgba(0,0,0,.35)'; round(c, px - q * .5, y - 5, q, 4, 2); c.fill(); }
  if (on) { c.strokeStyle = '#fff'; c.lineWidth = 3; round(c, px - r - 3, y - 14, r * 2 + 6, 27, 13); c.stroke(); } c.globalAlpha = 1;
}
// The Sound, Tune, Guitar and Drums strips. Each one can be switched off, or dragged by its name to anywhere on the board, even over the chart.
// at: null = its usual place, 'left' / 'right' = against the chart, or a number = distance from the chart's left edge in chart widths.
const GUIDES = ['sound', 'tune', 'guitar', 'drums'], guideSet = { guitar: { on: true, at: null }, sound: { on: true, at: null }, tune: { on: true, at: null }, drums: { on: true, at: null } };
try { const o = JSON.parse(localStorage.getItem('fret-guides') || '{}'); for (const k of GUIDES) if (o[k]) { guideSet[k].on = o[k].on !== false; const a = o[k].at; guideSet[k].at = a === 'left' || a === 'right' || Number.isFinite(a) ? a : null; } } catch { }
const keepGuides = () => { try { localStorage.setItem('fret-guides', JSON.stringify(guideSet)); } catch { } };
let strips = {}, held = null; // strips: where each one is now, { x, w, home, over }
function placeGuides() {
  if (!geo.w) return; const { guide, x, w } = geo, part = [.31, .2, .245, .245]; let home = 0, l = x - 3, r = x + w + 34;
  GUIDES.forEach((k, i) => { strips[k] = { w: guide * part[i], home }; home += guide * part[i]; });
  // strips set against the same side of the chart stand side by side, except ones that are off
  for (const k of [...GUIDES].reverse()) { const s = strips[k], g = guideSet[k]; if (g.at === 'left') { s.x = l - s.w; if (g.on) l -= s.w + 2; } }
  for (const k of GUIDES) { const s = strips[k], g = guideSet[k]; if (g.at === 'right') { s.x = r; if (g.on) r += s.w + 2; } else if (g.at == null) s.x = s.home; else if (g.at !== 'left') s.x = x + g.at * w; }
  if (held && held.moved) strips[held.k].x = held.x;
  for (const k of GUIDES) { const s = strips[k], b = $('g-' + k); s.x = Math.max(0, Math.min(W - s.w, s.x)); s.over = s.x + s.w > x + 4 && s.x < x + w - 4; s.bw = Math.max(s.w, 30); s.bx = Math.max(0, Math.min(W - s.bw, s.x + (s.w - s.bw) / 2)); b.style.left = s.bx + 'px'; b.style.width = s.bw + 'px'; b.setAttribute('aria-pressed', guideSet[k].on); b.classList.toggle('held', !!held && held.k === k && held.moved); }
  // names never cover each other: one that would goes a row lower, the ones that are off first
  const rows = [], high = $('g-sound').offsetHeight + 4; for (const k of [...GUIDES].sort((a, b) => guideSet[b].on - guideSet[a].on)) { const s = strips[k]; let n = 0; while (rows.some(o => o.n === n && s.bx < o.s.bx + o.s.bw - 7 && s.bx + s.bw > o.s.bx + 7)) n++; rows.push({ n, s }); $('g-' + k).style.top = 4 + n * high + 'px'; }
}
function drawGuide(lo, hi) {
  const c = cx; if (!strips.sound) return; const show = k => guideSet[k].on; let docked = 0; for (const k of GUIDES) if (show(k) && strips[k].x === strips[k].home) docked = Math.max(docked, strips[k].home + strips[k].w);
  if (docked) { c.fillStyle = '#10131b'; c.fillRect(0, 0, docked, H); }
  for (const k of GUIDES) { const s = strips[k]; if (!show(k)) continue; if (s.x !== s.home && !s.over) { c.fillStyle = 'rgba(16,19,27,.88)'; c.fillRect(s.x, 0, s.w, H); }
    c.save(); c.globalAlpha = s.over ? .62 : 1; const x = s.x, w = s.w;
    if (k === 'sound' && waves) { const m = x + w / 2, half = w / 2 - 3, step = s.over || s.x !== s.home ? 1 : 2; c.fillStyle = '#60daca'; for (let y = 0; y < H; y += step) { const a = Math.floor((secAt(y + step) - S.pad) * waves.r), b = Math.max(a + 1, Math.floor((secAt(y) - S.pad) * waves.r)); let v = 0; for (let i = Math.max(0, a); i < b && i < waves.p.length; i++) v = Math.max(v, waves.p[i]); c.fillRect(m - v * half, y, v * half * 2, step); }
      if (an) { c.fillStyle = '#fff'; c.globalAlpha = s.over ? .8 : .75; for (const h of an.hits) { const t = h.t + S.pad; if (t < lo) continue; if (t > hi) break; if (h.s >= .5) c.fillRect(x + 1, yOf(t) - .75, w - 2, 1.5); } } }
    if (k === 'tune' && an) { const bw = Math.min(9, w * .3); c.fillStyle = '#e4eafa'; for (const n of an.melody) { if (n.t + S.pad > hi) break; if (n.e + S.pad < lo) continue; const y = yOf(n.t + S.pad), top = yOf(n.e + S.pad); round(c, x + 3 + Math.max(0, Math.min(1, (n.p - 45) / 42)) * (w - bw - 6), top, bw, Math.max(4, y - top), 3); c.fill(); } }
    if (k === 'guitar' && an) { c.fillStyle = '#b79bff'; const l = an.guitar || []; for (let i = 0; i < l.length; i++) { const h = l[i], t = h.t + S.pad; if (t > hi) break; if (h.s < .6 || Math.max(t, h.e + S.pad) < lo) continue; let k = i + 1; while (k < l.length && l[k].s < .6) k++; const y = yOf(t), top = yOf(Math.min(h.e, k < l.length ? l[k].t - .04 : h.e) + S.pad), m = x + 5 + Math.max(0, Math.min(1, (h.p - 40) / 40)) * (w - 10); c.fillRect(m - 1.5, top, 3, Math.max(2, y - top)); c.fillRect(x + 2, y - 2, w - 4, h.s >= .75 ? 4 : 2); } }
    if (k === 'drums' && an) { const bw = Math.max(6, (w - 9) / 2), hits = (l, px, col, min) => { c.fillStyle = col; for (const h of l) { const t = h.t + S.pad; if (t < lo) continue; if (t > hi) break; if (h.s >= min) c.fillRect(px, yOf(t) - 2, bw, 4); } }; hits(an.kick, x + 3, '#ff8a5c', .65); hits(an.snare, x + 6 + bw, '#ffd23c', .7); }
    c.restore(); }
}
for (const k of GUIDES) {
  const b = $('g-' + k); let last = 0;
  const near = x => { const s = strips[k], left = geo.x - 3 - s.w, right = geo.x + geo.w + 34; return Math.abs(x - s.home) < 14 ? null : Math.abs(x - left) < 14 ? 'left' : Math.abs(x - right) < 14 ? 'right' : (x - geo.x) / geo.w; };
  b.addEventListener('pointerdown', e => { if (e.button || held) return; e.preventDefault(); b.focus({ preventScroll: true }); try { b.setPointerCapture(e.pointerId); } catch { } held = { k, id: e.pointerId, from: e.clientX, x0: strips[k].x, x: strips[k].x, moved: false }; });
  b.addEventListener('pointermove', e => { if (!held || held.id !== e.pointerId) return; const d = e.clientX - held.from; if (!held.moved && Math.abs(d) < 5) return; held.moved = true; guideSet[k].on = true; held.x = held.x0 + d; guideSet[k].at = near(held.x);
    if (typeof guideSet[k].at !== 'number') { const m = held.moved; held.moved = false; placeGuides(); held.moved = m; b.classList.add('held'); } else placeGuides(); draw(); });
  const done = e => { if (!held || held.id !== e.pointerId) return; const m = held.moved; held = null; if (!m && e.type === 'pointerup') { if (e.timeStamp - last < 350) { guideSet[k].at = null; guideSet[k].on = true; last = 0; } else { guideSet[k].on = !guideSet[k].on; last = e.timeStamp; } } keepGuides(); placeGuides(); draw(); };
  b.addEventListener('pointerup', done); b.addEventListener('pointercancel', done); b.addEventListener('contextmenu', e => e.preventDefault());
  b.addEventListener('keydown', e => { const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (d) { guideSet[k].at = (Math.max(0, Math.min(W - strips[k].w, strips[k].x + d * 8)) - geo.x) / geo.w; guideSet[k].on = true; } else if (e.key === 'Enter' || e.key === ' ') { if (e.repeat) return; guideSet[k].on = !guideSet[k].on; } else return; e.preventDefault(); e.stopPropagation(); keepGuides(); placeGuides(); draw(); });
}
let ovImg = null, overviewWidth = 0, overviewHeight = 0;
function drawOverview() {
  const w = ov.clientWidth, h = ov.clientHeight; if (!w || !S) return; const d = Math.min(2, devicePixelRatio || 1); overviewWidth = w; overviewHeight = h; ovImg ||= document.createElement('canvas'); ovImg.width = w * d; ovImg.height = h * d; const c = ovImg.getContext('2d'); c.scale(d, d); c.fillStyle = '#202631'; c.fillRect(0, 0, w, h); const L = len(), X = s => s / L * w;
  if (waves) { c.fillStyle = '#426e78'; for (let i = 0; i < w; i++) { const a = Math.floor((i / w * L - S.pad) * waves.r), b = Math.floor(((i + 1) / w * L - S.pad) * waves.r) + 1; let v = 0; for (let k = Math.max(0, a); k < b && k < waves.p.length; k++) v = Math.max(v, waves.p[k]); c.fillRect(i, h * .66 - v * h * .3, 1, v * h * .6); } }
  for (const s of solosNow()) { const a = X(M.sec(s.t)), w = Math.max(3, X(M.sec(s.t + s.l)) - a); c.fillStyle = 'rgba(255,122,214,.3)'; c.fillRect(a, 18, w, h); c.fillStyle = '#ff8fd8'; c.fillRect(a, 18, w, 3); }
  for (const s of cur().sp) { c.fillStyle = 'rgba(120,215,255,.35)'; c.fillRect(X(M.sec(s.t)), 18, Math.max(2, X(M.sec(s.t + s.l)) - X(M.sec(s.t))), h); }
  for (const n of cur().n) { const f = n.f === 7 ? 2 : n.f; c.fillStyle = n.f === 7 ? OPEN : COL[f]; const a = X(M.sec(n.t)); c.fillRect(a, 21 + f * (h - 25) / 5, Math.max(1.5, X(M.sec(n.t + n.l)) - a), 4); }
  c.fillStyle = '#e4eafa'; for (const k of marks()) c.fillRect(X(M.sec(k.t)), h - 5, 2, 5);
  c.font = '600 13px "Segoe UI",sans-serif'; c.textBaseline = 'middle'; let end = -9; for (const e of [...S.events].sort((a, b) => a.t - b.t)) if (e.x.startsWith('section ')) { const a = X(M.sec(e.t)); c.fillStyle = '#ffd23c'; c.fillRect(a, 0, 1.5, h); const n = e.x.slice(8), tw = c.measureText(n).width; if (a > end && a + tw + 6 < w) { c.fillText(n, a + 5, 9); end = a + tw + 12; } }
}
const drawPlayhead = () => { if (ovImg) { ox.clearRect(0, 0, overviewWidth, overviewHeight); ox.drawImage(ovImg, 0, 0, overviewWidth, overviewHeight); if (area) { const a = M.sec(area.a) / len() * overviewWidth, z = M.sec(area.z) / len() * overviewWidth, h = overviewHeight; ox.fillStyle = 'rgba(113,239,207,.24)'; ox.fillRect(a, 0, z - a, h); ox.strokeStyle = '#71efcf'; ox.lineWidth = 2; ox.strokeRect(a + 1, 1, Math.max(2, z - a - 2), h - 2); ox.fillStyle = '#71efcf'; for (const x of [a, z]) { round(ox, x - 4, h / 2 - 9, 8, 18, 4); ox.fill(); } } ox.fillStyle = '#fff'; ox.fillRect(now / len() * overviewWidth - 1, 0, 2.5, overviewHeight); } };
{ const d0 = draw; draw = () => { d0(); drawPlayhead(); }; }

// ---------- mouse and touch ----------
let ghost = null, drag = null, lastTap = null; // lastTap: the note just tapped, so a second quick tap on it deletes it
const pos = e => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
const laneAt = x => Math.floor((x - geo.x) / geo.lane);
function hit(p, finger) { const bars = tool === 'bar', mid = n => (yOf(M.sec(n.t + n.l)) < p.y && p.y < yOf(M.sec(n.t))); // whatever is closest to the pointer: a note, a tap's white line, the end of a hold, or a hold's body
  const f = laneAt(p.x); if (f < 0 || f > 4) return null; let best = null, bd = 1e9; const near = (n, part, y, reach) => { const d = Math.abs(y - p.y); if (d < reach && d < bd) { bd = d; best = { n, part }; } };
  const reach = finger ? Math.max(15, Math.min(24, (yOf(0) - yOf(M.sec(snapStep()) - M.sec(0))) * .5)) : 15;
  if (!bars) {
    // Groups are sorted. Only inspect heads within the pointer's hit radius.
    const first = secAt(p.y + reach), last = secAt(p.y - reach);
    let left = 0, right = groups.length;
    while (left < right) {
      const mid = (left + right) >>> 1;
      if (groups[mid].s < first) left = mid + 1;
      else right = mid;
    }
    for (let i = left; i < groups.length && groups[i].s <= last; i++) {
      for (const n of groups[i].n) if (n.f === f || n.f === 7) near(n, 'head', yOf(groups[i].s), reach);
    }
  }
  for (const k of marks()) { near(k, 'mark', yOf(M.sec(k.t)), finger ? reach : 13); if (k.l) near(k, 'tail', yOf(M.sec(k.t + k.l)), 10); }
  if (!bars && bd > 0) for (const g of groups) for (const n of g.n) if (n.l && n.f === f) near(n, 'tail', yOf(M.sec(n.t + n.l)), 10);
  if (!best) for (const k of marks()) if (k.l && mid(k) && Math.abs(p.x - geo.x - geo.w / 2) < geo.w * .2) best = { n: k, part: 'body' };
  if (!best && !bars) for (const g of groups) for (const n of g.n) if (n.l && n.f === f && p.y > yOf(M.sec(n.t + n.l)) && p.y < yOf(g.s) && Math.abs(p.x - (geo.x + (f + .5) * geo.lane)) < 12) best = { n, part: 'body' };
  return best;
}
const wipe = list => { const k = new Set(list); cur().n = cur().n.filter(n => !k.has(n)); cur().m = marks().filter(n => !k.has(n)); for (const n of list) sel.delete(n); };
function selectionChanged() {
  if (!panelTimer) panelTimer = setTimeout(updatePanels, 40);
}
cv.addEventListener('pointerdown', e => {
  if (!S) return;
  if (src && e.button === 0 && tool !== 'draw') stop();
  if (e.button === 1) return; cv.focus({ preventScroll: true }); const p = pos(e), finger = e.pointerType !== 'mouse', h = hit(p, finger), f = laneAt(p.x), was = lastTap; lastTap = null; try { cv.setPointerCapture(e.pointerId); } catch { }
  if (p.x < geo.x - 14 || p.x > geo.x + geo.w + 14) { if (e.shiftKey || tool === 'select') drag = { kind: 'box', x1: p.x, x2: p.x, s1: secAt(p.y), s2: secAt(p.y), add: new Set(sel) }; else { if (src) stop(); drag = { kind: 'scroll', y: p.y, now }; } return; }
  if (was && !e.button && !e.shiftKey && !e.ctrlKey && !e.metaKey && e.timeStamp - was.at < 400 && Math.hypot(p.x - was.x, p.y - was.y) < 28 && (cur().n.includes(was.n) || marks().includes(was.n))) { drag = null; change(() => wipe([was.n])); return; }
  const before = frozen();
  if (e.button === 2 || tool === 'erase') { drag = { kind: 'erase', before, any: false }; if (h) { wipe([h.n]); drag.any = true; refresh(true); } return; }
  if (h && h.part === 'mark' && tool === 'draw' && !finger && !e.shiftKey && !e.ctrlKey && !e.metaKey) { const n = { t: h.n.t, f, l: h.n.l }; wipe([h.n]); cur().n.push(n); sel = new Set([n]); refresh(true); drag = { kind: 'new', before, n, y: p.y, x: p.x, l: n.l, again: true }; return; }
  // a plain press takes only what is under the pointer; Shift (or Ctrl) works on several together
  const more = e.shiftKey || e.ctrlKey || e.metaKey || (e.pointerType === 'touch' && tool === 'select' && h && sel.has(h.n));
  if (h && !(h.part === 'body' && tool === 'draw' && !finger)) {
    const had = sel.has(h.n); if (!more) sel = new Set([h.n]); else sel.add(h.n);
    if (h.part === 'tail') drag = { kind: 'tail', before, n: h.n, x: p.x, y: p.y, off: more && had, base: [...sel].map(n => [n, n.l]) };
    else drag = { kind: 'move', before, n: h.n, y: p.y, x: p.x, off: more && had && e.pointerType !== 'touch', base: [...sel].map(n => [n, n.t, n.f]), t: h.n.t, grab: M.tick(secAt(p.y)) - h.n.t };
    selectionChanged(); draw(); return;
  }
  if (e.shiftKey || tool === 'select') { drag = { kind: 'box', x1: p.x, x2: p.x, s1: secAt(p.y), s2: secAt(p.y), add: e.shiftKey ? new Set(sel) : new Set() }; sel = new Set(drag.add); selectionChanged(); draw(); return; }
  if (f < 0 || f > 4) return;
  if (tool === 'bar') { const n = { t: snapTo(M.tick(secAt(p.y))), f: 9, l: 0 }; marks().push(n); sel.clear(); refresh(true); drag = { kind: 'new', before, n, y: p.y }; return; }
  const n = { t: snapTo(M.tick(secAt(p.y))), f, l: 0 }; cur().n.push(n); sel = new Set([n]); refresh(true); drag = { kind: 'new', before, n, y: p.y };
});
cv.addEventListener('pointermove', e => {
  const p = pos(e); if (!S) return;
  if (!drag) { const f = laneAt(p.x), h = f >= 0 && f < 5 && hit(p); cv.style.cursor = h ? h.part === 'tail' ? 'ns-resize' : h.part === 'mark' && tool === 'draw' && e.pointerType === 'mouse' ? 'copy' : 'grab' : p.x < geo.x || p.x > geo.x + geo.w ? 'ns-resize' : 'crosshair'; const g = f >= 0 && f < 5 && (!h || h.part === 'mark') ? { f, t: h ? h.n.t : snapTo(M.tick(secAt(p.y))) } : null; if (JSON.stringify(g) !== JSON.stringify(ghost)) { ghost = g; if (!src) draw(); } return; }
  const t = snapTo(M.tick(secAt(p.y)));
  if (drag.kind === 'box') { drag.x2 = p.x; drag.s2 = secAt(p.y); sel = new Set(drag.add); const a = Math.min(drag.s1, drag.s2), b = Math.max(drag.s1, drag.s2), l = laneAt(Math.min(drag.x1, drag.x2)), r = laneAt(Math.max(drag.x1, drag.x2)); for (const g of groups) if (g.s >= a && g.s <= b) for (const n of g.n) if (n.f === 7 || (n.f >= l && n.f <= r)) sel.add(n); for (const k of marks()) { const s = M.sec(k.t); if (s >= a && s <= b) sel.add(k); } selectionChanged(); draw(); }
  else if (drag.kind === 'scroll') seek(drag.now + (p.y - drag.y) / zoom);
  else if (drag.kind === 'erase') { const h = hit(p); if (h && h.part !== 'body') { wipe([h.n]); drag.any = true; refresh(true); } }
  else if (drag.kind === 'new') { const l = drag.y - p.y > 12 ? Math.max(0, t - drag.n.t) : drag.l || 0; if (l !== drag.n.l) { drag.n.l = l; draw(); } }
  else if (drag.kind === 'tail') { if (!drag.any && Math.abs(p.y - drag.y) < 7) return; const o = drag.base.find(b => b[0] === drag.n), d = Math.max(0, t - drag.n.t) - o[1]; for (const [n, l] of drag.base) if (l || n === drag.n) n.l = Math.max(0, l + d); drag.any = true; draw(); }
  else if (drag.kind === 'move') { if (!drag.any && Math.hypot(p.x - drag.x, p.y - drag.y) < 7) return; drag.any = true; const to = M.tick(secAt(p.y)) - drag.grab; let dt = Math.abs(to - drag.t) < snapStep() / 2 ? 0 : snapTo(to) - drag.t, df = !(drag.n.f < 5) ? 0 : Math.max(0, Math.min(4, laneAt(p.x))) - drag.base.find(b => b[0] === drag.n)[2]; dt = Math.max(dt, -Math.min(...drag.base.map(b => b[1]))); const fs = drag.base.map(b => b[2]).filter(f => f < 5); if (fs.length) df = Math.max(-Math.min(...fs), Math.min(4 - Math.max(...fs), df)); if (drag.dt === dt && drag.df === df) return;
    drag.dt = dt; drag.df = df;
    for (const [n, t, f] of drag.base) { n.t = t + dt; if (f < 5) n.f = f + df; } sortNotes(cur().n); groups = groupsOf(cur().n); for (const g of groups) { g.s = M.sec(g.t); g.kind = 0; } draw(); }
});
const up = e => { if (e && e.pointerId != null) endTap('p' + e.pointerId); if (!drag) return; const d = drag; drag = null; if (e && e.type === 'pointerup' && !d.any && (d.kind === 'move' || d.kind === 'tail' || d.again && d.n.l === d.l)) lastTap = { n: d.n, x: d.x, y: d.y, at: e.timeStamp }; if (d.kind === 'new' || d.any) { if (tool === 'bar') sel.clear(); /* so a pattern goes on every bar, not just this one */ remember(d.before);
    if (d.kind === 'new' || d.kind === 'erase') mappingChanged();
    else refresh(true); } else { if (d.off) sel.delete(d.n); selectionChanged(); draw(); } };
cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up); cv.addEventListener('pointerleave', () => { ghost = null; if (!drag && !src) draw(); }); cv.addEventListener('contextmenu', e => e.preventDefault());
cv.addEventListener('wheel', e => { if (!S) return; e.preventDefault(); if (e.ctrlKey || e.metaKey) { $('zoom').value = zoom = Math.max(90, Math.min(700, zoom * Math.exp(-e.deltaY * .002))); paintRanges(); draw(); } else seek(now - e.deltaY * (e.deltaMode ? 16 : 1) / zoom); }, { passive: false });

// ---------- keys ----------
const liveKeys = {};
function startLive(k, f, event) { const pressed = inputTime(event), t = snapTo(M.tick(pressed)), old = cur().n.find(n => n.t === t && n.f === f); if (old) { liveKeys[k] = { n: old, l: old.l, at: pressed }; return; } remember(); const n = { t, f, l: 0 }; cur().n.push(n); liveKeys[k] = { n, l: 0, at: pressed }; const at = nextG; refresh(true); nextG = Math.max(at, groups.findIndex(g => g.s > now + .02)); if (nextG < 0) nextG = groups.length; const g = groups.find(g => g.t === t); if (g) g.fresh = true; }
function growLive(k) { const v = liveKeys[k]; if (now - v.at > .28) v.n.l = Math.max(v.l, snapTo(M.tick(now)) - v.n.t); }
function endLive(k) { delete liveKeys[k]; mappingChanged(); }
function shiftSel(dt, df) { const a = [...sel], fs = a.map(n => n.f).filter(f => f < 5); if (a.some(n => n.t + dt < 0) || fs.some(f => f + df < 0 || f + df > 4)) return; change(() => a.forEach(n => { n.t += dt; if (n.f < 5) n.f += df; })); }
const drop = () => { if (sel.size) change(() => wipe([...sel])); };
const copy = () => { if (!sel.size) return; const a = [...sel], t = Math.min(...a.map(n => n.t)); clip = a.map(n => ({ ...n, t: n.t - t })); say(`Copied ${a.length} note${a.length > 1 ? 's' : ''}`, 1500); };
addEventListener('keydown', e => {
  if ($('guide').open || !$('cal').hidden || e.target.matches('input, select, textarea')) return;
  if (e.key === ' ' && e.target.matches('button, summary')) return;
  if (e.key === '?') return $('help').click();
  if (e.key === 'Escape' && $('app').classList.contains('focused')) return $('focusMode').click();
  if (!S) return; const k = e.key.toLowerCase(), c = e.ctrlKey || e.metaKey; let used = true;
  if (c) { if (k === 'z') e.shiftKey ? travel(redo, undo) : travel(undo, redo); else if (k === 'y') travel(redo, undo); else if (k === 'c') copy(); else if (k === 'x') { copy(); drop(); } else if (k === 'v' && clip) { const t = snapTo(M.tick(now)); change(() => { const a = clip.map(n => ({ ...n, t: n.t + t })); cur().n.push(...a.filter(n => n.f !== 9)); marks().push(...a.filter(n => n.f === 9)); sel = new Set(a); }); } else if (k === 'a') { sel = new Set(cur().n); ui(); draw(); } else used = false; }
  else if (k === ' ') { if (e.repeat) ; else src ? stop() : play(); }
  else if (/^[0-5]$/.test(k)) { if (e.repeat) { } else { const f = k === '0' ? 7 : k - 1; if (src) startLive(k, f, e); else { const t = snapTo(M.tick(now)), o = cur().n.find(n => n.t === t && n.f === f); change(() => { if (o) return wipe([o]); const k = marks().filter(k => k.t === t); wipe(k); const n = { t, f, l: k.length ? k[0].l : 0 }; cur().n.push(n); sel = new Set([n]); }, true); } } }
  else if (k === 't') { if (!e.repeat) startTap('key', e); } else if (k === 'n') nextMark();
  else if (k === 'delete' || k === 'backspace') drop(); else if (k === 'escape') { if (area) $('areaClose').click(); sel.clear(); ui(); draw(); }
  else if (k === 'arrowup' || k === 'arrowdown') { const d = k === 'arrowup' ? 1 : -1; if (e.shiftKey && sel.size && !src) shiftSel(d * snapStep(), 0); else seek(M.sec(Math.max(0, snapTo(M.tick(now)) + d * Math.max(snapStep(), S.res / 8)))); }
  else if ((k === 'arrowleft' || k === 'arrowright') && (sel.size === 1 || e.shiftKey && sel.size)) shiftSel(0, k === 'arrowright' ? 1 : -1); else used = false;
  if (used) e.preventDefault();
});
addEventListener('keyup', e => { if (e.key.toLowerCase() === 't') endTap('key'); if (liveKeys[e.key]) endLive(e.key); else if (e.key === ' ' && e.target.tagName === 'BUTTON') e.preventDefault(); });
addEventListener('blur', () => { for (const k in tapping) endTap(k); for (const k in liveKeys) endLive(k); });

// ---------- tapping, then patterns ----------
const tapping = {}; let pass = [], startF = 0;
function startTap(id, event) {
  if (!S || !buf) return; if (!src) { play(); return; } if (tapping[id]) return;
  const s = inputTime(event), t = snapTo(M.tick(s)); remember(); let k = marks().find(k => k.t === t); if (!k) { k = { t, f: 9, l: 0 }; const list = marks();
    let i = list.length;
    while (i && list[i - 1].t > t) i--;
    list.splice(i, 0, k);
  } tapping[id] = { k, at: s }; if (!pass.includes(k)) pass.push(k); $('pad').classList.add('on'); mappingChanged();
}
function growTap(id) { const v = tapping[id]; if (now - v.at > .3) v.k.l = Math.max(0, snapTo(M.tick(now)) - v.k.t); }
function endTap(id) { if (!tapping[id]) return; delete tapping[id]; $('pad').classList.remove('on'); mappingChanged(); }
function nextMark() { const a = marks(); if (!a.length) return say('No taps waiting. Press Tap while the song plays to add some.'); if (src) stop(); const k = a.find(k => M.sec(k.t) > now + .004) || a[0]; sel.clear(); seek(M.sec(k.t)); ui(); }
let armed = false; // touch browsers only allow sound to start when the finger lifts
$('pad').addEventListener('pointerdown', e => { if (e.button) return; e.preventDefault(); try { $('pad').setPointerCapture(e.pointerId); } catch { } if (src) startTap('p' + e.pointerId, e); else armed = true; });
for (const v of ['pointerup', 'pointercancel']) $('pad').addEventListener(v, e => endTap('p' + e.pointerId)); $('pad').addEventListener('contextmenu', e => e.preventDefault());
$('pad').addEventListener('click', e => { if (armed) { armed = false; if (!src) play(); } else if (!e.detail) { startTap('kb'); endTap('kb'); } });
// each pattern gives fret(s) for the i-th note, counted from the fret it starts on
const PATTERNS = {
  'Up': (i, s) => [(s + i) % 5], 'Down': (i, s) => [((s - i) % 5 + 5) % 5], 'Up and down': (i, s) => { const x = (s + i) % 8; return [x < 5 ? x : 8 - x]; },
  'Zigzag': (i, s) => [(s + [0, 2, 1, 3][i % 4]) % 5], 'Trill': (i, s) => [i % 2 ? (s < 4 ? s + 1 : 3) : s], 'Same fret': (i, s) => [s], 'Chords': (i, s) => [s, s < 3 ? s + 2 : s - 2], 'Follow the tune': null };
function target() { const a = [...sel], m = a.filter(n => n.f === 9); if (m.length) return { list: m, marks: true, text: `${m.length} selected tap${m.length > 1 ? 's' : ''}` }; if (a.length) { const g = new Map(); for (const n of a) g.set(n.t, { t: n.t, l: Math.max(n.l, g.has(n.t) ? g.get(n.t).l : 0) }); return { list: [...g.values()], marks: false, text: `${g.size} selected note${g.size > 1 ? 's' : ''}` }; } return { list: [...marks()], marks: true, text: `all ${marks().length} taps` }; }
function fill(name, own) {
  const T = target(), list = T.list.map(k => ({ t: k.t, l: k.l })).sort((a, b) => a.t - b.t); if (!list.length) return say('Tap along with the song first, or select some notes.'); if (src) stop();
  const bar = 4 * S.res, runs = []; list.forEach((k, i) => i && k.t - list[i - 1].t <= bar ? runs[runs.length - 1].push(k) : runs.push([k])); let gone = 0;
  change(() => {
    const old = new Set([...sel].filter(n => n.f !== 9)), D = cur();
    if (T.marks) { const at = new Set(list.map(k => k.t)), clear = $('clear').checked, keep = D.n.filter(n => !at.has(n.t) && !(clear && runs.some(r => n.t >= r[0].t && n.t <= r[r.length - 1].t + r[r.length - 1].l))); gone = D.n.length - keep.length; D.n = keep; for (const n of keep) for (const r of runs) if (n.t < r[0].t && n.t + n.l > r[0].t - S.res / 8) n.l = Math.max(0, r[0].t - S.res / 8 - n.t | 0); wipe(marks().filter(k => at.has(k.t))); }
    else D.n = D.n.filter(n => !old.has(n));
    const add = []; for (const r of runs) { let f = startF, last = null; r.forEach((k, i) => { let fs;
      if (own) fs = own[i % own.length]; else if (PATTERNS[name]) fs = PATTERNS[name](i, startF);
      else { const s = M.sec(k.t) - S.pad; let b = null; for (const m of an.melody) if ((s >= m.t - .09 && s < m.e) && (!b || Math.abs(m.t - s) < Math.abs(b.t - s))) b = m; if (b) { const p = Math.round(b.p); if (last != null && p !== last) { const d = Math.sign(p - last) * (Math.abs(p - last) > 6 ? 2 : 1); f = Math.max(0, Math.min(4, f + d)); } last = p; } fs = [f]; }
      for (const x of fs) add.push({ t: k.t, f: x, l: k.l }); }); }
    D.n.push(...add); sel = new Set(add);
  });
  say(`${own ? 'Your pattern' : name} is on ${list.length} note${list.length > 1 ? 's' : ''}${gone ? `, replacing ${gone} old one${gone > 1 ? 's' : ''}` : ''}. Pick another to swap it.`);
}
function tapUi() {
  chartUi(); styleUi(); soloUi(); if (typeof hwSync === 'function') hwSync(); if (window.whamSync) whamSync(); const n = marks().length, T = target(); $('padT').textContent = src ? 'Tap' : 'Play and tap'; areaUi(); $('tapT').textContent = T.list.length ? `Pattern goes on ${T.text}.${n && T.list.length !== n ? ` ${n} tap${n > 1 ? 's' : ''} waiting.` : ''}` : 'Play the song and press Tap (or T) wherever a note should go. Hold it for a held note. Or press Add white bars and place them on the board yourself.';
  document.querySelectorAll('#pats button').forEach(b => b.disabled = !T.list.length || b.dataset.p === 'Follow the tune' && !an); $('ownB').disabled = !T.list.length; $('next').disabled = $('untap').disabled = !n; document.querySelectorAll('#from button').forEach((b, i) => b.setAttribute('aria-pressed', i === startF));
}
$('from').innerHTML = NAMES.map((n, i) => `<button aria-label="Start on ${n}" title="${n}" data-i="${i}" style="background:${COL[i]}"></button>`).join(''); $('pats').innerHTML = Object.keys(PATTERNS).map(p => `<button data-p="${p}">${p}</button>`).join('');
$('from').onclick = e => { if (e.target.dataset.i) { startF = +e.target.dataset.i; tapUi(); } }; $('pats').onclick = e => { if (e.target.dataset.p) fill(e.target.dataset.p); };
const useOwn = () => { let w = $('own').value.trim().split(/[\s,]+/).filter(Boolean); if (w.length === 1 && w[0].length > 3) w = [...w[0]]; if (!w.length || w.some(x => !/^[0-5]+$/.test(x))) return say('Type frets 1 to 5 with spaces, like 1 2 3 2. Put 13 together for a chord, and use 0 for open.'); fill('', w.map(x => [...new Set(x)].map(c => c === '0' ? 7 : c - 1))); };
$('ownB').onclick = useOwn; $('own').onkeydown = e => { if (e.key === 'Enter') useOwn(); };
$('next').onclick = nextMark; $('untap').onclick = () => { const n = marks().length; change(() => wipe([...marks()])); say(`Removed ${n} tap${n > 1 ? 's' : ''}. Undo brings them back.`); };

// ---------- picking an area on the timeline, and new notes for it ----------
let area = null, looping = false; // area: { a, z } in ticks; ideas: { list, i, own, chart, diff, mark } while flipping through suggestions
const partsOf = () => { const e = S.events.filter(e => e.x.startsWith('section ')).sort((a, b) => a.t - b.t), end = Math.ceil(M.tick(len()) / S.res) * S.res; return e.map((x, i) => ({ a: x.t, z: e[i + 1] ? e[i + 1].t : end, name: x.x.slice(8) })).filter(p => p.z > p.a); };
function setArea(a, z) { closeIdeas(); $('copyTo').hidden = true; area = a == null ? null : { a: Math.max(0, Math.min(a, z)), z: Math.max(a, z) }; if (!area) looping = false; areaUi(); draw(); }
// Notes for the area, each made a different way. Only ideas that differ from each other and from what is there are kept.
function ideasFor(a, z) {
  const res = S.res, g = { pad: S.pad, tempo: S.tempo }, own = cur().n, inside = n => n.t >= a && n.t < z, gap = { Expert: .09, Hard: .2, Medium: .36, Easy: .68 }[diff], mine = own.filter(inside), rest = own.filter(n => !inside(n)), out = [], seen = new Set();
  const sign = l => groupsOf(l).map(x => x.t + ':' + x.n.map(n => n.f + (n.l > res / 2 ? 'h' : '')).sort()).join(' ');
  seen.add(sign(mine));
  const add = (name, notes) => { try { const l = tidy(notes().filter(inside).map(n => ({ ...n, l: Math.max(0, Math.min(n.l, z - n.t - res / 8 | 0)) }))), k = sign(l); if (groupsOf(l).length < 2 || seen.has(k)) return; seen.add(k); out.push({ name, notes: l }); } catch (e) { console.warn(name, e); } };
  if (an) { // a part that sounds like this one and already has notes
    let best = null; for (const p of others({ a, z })) { if (groupsOf(own.filter(n => n.t >= p.a && n.t < p.z)).length < 4) continue; const l = lineUp(p, { a, z }); if (l.score >= LIKE[0] && (!best || l.score > best.l)) best = { p, l: l.score }; }
    if (best) add(`Like ${best.p.name}, matched`, () => { const c = copyPart(best.p, { a, z }); return c ? [...mine.filter(n => n.t < c.a || n.t >= c.z), ...c.notes] : []; });
  }
  if (an) {
    const from = M.sec(a) - S.pad - 20, to = M.sec(z) - S.pad + 20, near = { ...an }; for (const k of ['melody', 'guitar', 'hits', 'kick', 'snare', 'hat']) near[k] = (an[k] || []).filter(h => h.t >= from && h.t <= to);
    const auto = o => () => autoChart(near, g, res, { follow: 'both', density: .7, holds: 1, taps: true, ...o }).d[diff].n;
    // learn from the player's other notes, so the idea sounds like the rest of the chart
    const saved = styles[stylePick]; if (saved) add(`Like ${stylePick}`, () => { const w = chartLike(saved, near, g, res); return w ? w.d[diff].n : []; });
    const base = groupsOf(rest).length >= 24 ? rest : own; let style = null; if (groupsOf(base).length >= 24) try { style = learnStyle(base, an, g, res); } catch { }
    const like = n => applyStyle(style, { Expert: { n }, Hard: { n: [] }, Medium: { n: [] }, Easy: { n: [] } }, near, g, res).d.Expert.n.filter(x => n.some(y => y.t === x.t)); // no extra moments, only the player's frets and holds
    if (style) add('Like the rest of your chart', () => {
      const V = songView(near, g, res), c = []; for (let t = Math.ceil(a / (res / 4)) * res / 4; t < z; t += res / 4) { const s = dot(style.w, slotX(t, V, res)); if (s >= style.thr) c.push({ t, s }); }
      const G = groupsOf(base), most = Math.ceil(G.length / Math.max(res, G[G.length - 1].t - G[0].t) * (z - a) * 1.15), keep = []; for (const k of c.sort((x, y) => y.s - x.s)) if (keep.length < most && keep.every(t => Math.abs(M.sec(t) - M.sec(k.t)) >= gap - .012)) keep.push(k.t); return like(keep.sort((x, y) => x - y).map(t => ({ t, f: 0, l: 0 })));
    });
    if (style && mine.length) add('Your rhythm, new frets', () => { const m = new Map(mine.map(n => [n.t, Math.max(...mine.filter(o => o.t === n.t).map(o => o.l))])); return like([...m].map(([t, l]) => ({ t, f: 0, l }))); });
    add('Follows the guitar', auto({ follow: 'guitar', density: .85, holds: 1 }));
    add('Follows the singing', auto({ follow: 'melody', density: .85, holds: 2 }));
    add('Hits the drums', auto({ follow: 'drums', density: .75 }));
    add('Everything mixed', auto({ density: .9 }));
    if (mine.length) add('Yours, with more notes', () => { const all = mine.map(n => ({ ...n })), was = all.length; for (const o of ['guitar', 'melody', 'both', 'drums']) for (const x of groupsOf(auto({ follow: o, density: 1 })().filter(inside))) if (all.every(n => Math.abs(M.sec(n.t) - M.sec(x.t)) >= gap - .012 && !(x.t > n.t && x.t < n.t + n.l + res / 8))) all.push({ ...x.n[0], l: 0 }); return all.length > was ? all : []; });
  }
  const before = own.filter(n => n.t >= a - (z - a) && n.t < a); if (before.length > 2) add('Repeats the part before', () => before.map(n => ({ ...n, t: n.t + z - a })));
  const G = groupsOf(mine); if (G.length > 5) add('Yours, with fewer notes', () => { const keep = []; for (const x of [...G].sort((p, q) => (q.t % res === 0) - (p.t % res === 0) || (q.t % (res / 2) === 0) - (p.t % (res / 2) === 0) || p.t - q.t)) if (keep.every(k => Math.abs(M.sec(k.t) - M.sec(x.t)) >= Math.max(gap * 1.8, .24))) keep.push(x); return keep.length < G.length * .9 ? keep.flatMap(x => x.n) : []; });
  if (mine.length) add('Yours, flipped', () => { const top = diff === 'Easy' ? 2 : diff === 'Medium' ? 3 : 4; return mine.map(n => ({ ...n, f: n.f > 4 ? n.f : Math.max(0, top - n.f) })); });
  return out;
}
// ---------- copying a part (say, a chorus) to where it comes back ----------
// What the song does on every 16th of the grid, so two places can be compared: kick, snare, other hits, singing and its pitch, and the chords.
let ear = null;
function listenGrid() {
  const key = JSON.stringify([S.pad, S.tempo, S.res]); if (ear && ear.an === an && ear.key === key) return ear;
  const q = S.res / 4, N = Math.ceil(M.tick(len()) / q) + 1, mk = () => new Float32Array(N), ch = { kick: mk(), snare: mk(), hits: mk(), guitar: mk(), sing: mk() }, pitch = mk(), put = (a, t, s) => { const i = Math.round(M.tick(t + S.pad) / q); if (i >= 0 && i < N) a[i] = Math.max(a[i], Math.min(1.5, s)); };
  for (const k of ['kick', 'snare', 'hits', 'guitar']) for (const h of an[k] || []) put(ch[k], h.t, h.s);
  for (const n of an.melody) { put(ch.sing, n.t, 1); const a = Math.max(0, Math.round(M.tick(n.t + S.pad) / q)), z = Math.min(N, Math.max(a + 1, Math.round(M.tick(n.e + S.pad) / q))); for (let i = a; i < z; i++) pitch[i] = n.p; }
  const F = an.feats || [], chord = Array.from({ length: N }, (_, i) => F[Math.min(F.length - 1, Math.max(0, Math.floor((M.sec(i * q) - S.pad) * an.featRate)))]);
  return ear = { an, key, q, N, ch, pitch, chord: F.length ? chord : null };
}
// How alike two places sound, 0 to 1. i, j: first 16ths; n: how many.
function alike(i, j, n) {
  const { N, ch, pitch, chord } = ear; let s = 0, w = 0; if (i < 0 || j < 0) { const c = Math.max(-i, -j); i += c; j += c; n -= c; } n = Math.min(n, N - i, N - j); if (n < 16) return 0;
  for (const [k, g] of [['kick', 1], ['snare', 1], ['hits', 1], ['guitar', 1], ['sing', .8]]) { let x = 0, a = 0, b = 0; for (let t = 0; t < n; t++) { const u = ch[k][i + t], v = ch[k][j + t]; x += u * v; a += u * u; b += v * v; } if (a + b < 3) continue; s += g * x / (Math.sqrt(a * b) || 1); w += g; }
  { let same = 0, on = 0; for (let t = 0; t < n; t++) { const u = pitch[i + t], v = pitch[j + t]; if (!u && !v) continue; on++; if (u && v && Math.abs(u - v) < .8) same++; } if (on > 12) { s += 1.6 * same / on; w += 1.6; } }
  if (chord) { let x = 0, m = 0; for (let t = 0; t < n; t += 4) { const u = chord[i + t], v = chord[j + t]; let d = 0, a = 0, b = 0; for (let c = 0; c < 12; c++) { d += u[c] * v[c]; a += u[c] * u[c]; b += v[c] * v[c]; } x += Math.max(0, d / (Math.sqrt(a * b) || 1)); m++; } s += 1.6 * Math.max(0, (x / m - .5) * 2); w += 1.6; }
  return w ? s / w : 0;
}
// Where the part from `s` starts inside `d`: tries every beat, because part names are rarely on the exact beat.
function lineUp(s, d) {
  const { q } = listenGrid(), i = Math.round(s.a / q), n = Math.round((s.z - s.a) / q), j0 = Math.round(d.a / q), dn = Math.round((d.z - d.a) / q); let best = { score: -1 };
  for (let k = -64; k <= dn - Math.min(n, dn) + 64; k += 2) { const j = j0 + k, from = Math.max(0, -k), m = Math.min(n, j0 + dn - j) - from; if (m < Math.min(16, n)) continue; const cover = m / Math.min(n, dn), v = alike(i + from, j + from, m), r = v - (k % 16 ? .015 : 0) - (k % 4 ? .05 : 0) - (k ? .01 : 0) - .15 * (1 - Math.min(1, cover)); if (r > best.r || best.score < 0) best = { r, score: v, off: (j - i) * q }; }
  return best;
}
// The notes of part `s`, refitted to what the drums and singing do in part `d`.
function copyPart(s, d) {
  const L = lineUp(s, d); if (L.score < 0) return null; const res = S.res, q = res / 4, off = L.off, a = Math.max(d.a, s.a + off), z = Math.min(d.z, s.z + off); if (z - a < res) return null;
  const G = groupsOf(cur().n.filter(n => n.t >= s.a && n.t < s.z && n.t + off >= a && n.t + off < z)); if (!G.length) return null;
  const ev = {}; for (const k of ['kick', 'snare', 'hits', 'guitar']) ev[k] = (an[k] || []).map(h => ({ t: M.tick(h.t + S.pad), s: h.s })); ev.sing = an.melody.map(n => ({ t: M.tick(n.t + S.pad), e: M.tick(n.e + S.pad), s: 1 }));
  const near = (k, t, w, min = 0) => { let b = null; const l = ev[k]; let lo = 0, hi = l.length; while (lo < hi) { const c = lo + hi >> 1; if (l[c].t < t - w) lo = c + 1; else hi = c; } for (; lo < l.length && l[lo].t <= t + w; lo++) if (l[lo].s >= min && (!b || Math.abs(l[lo].t - t) < Math.abs(b.t - t))) b = l[lo]; return b; };
  const tol = t => Math.min(res * .2, .07 * M.bpm(t) / 60 * res), kinds = ['snare', 'kick', 'guitar', 'sing', 'hits'], exact = [], out = []; let moved = 0, dropped = 0, added = 0; const hitBy = { kick: [], snare: [] };
  for (const g of G) {
    const t = g.t + off, w = tol(t), on = kinds.filter(k => near(k, g.t, w, .5)); for (const k of ['kick', 'snare']) if (on.includes(k)) hitBy[k].push(g);
    for (const n of g.n) exact.push({ ...n, t }); let u = t;
    if (on.length && !on.some(k => near(k, t, w * 1.3))) { // what this note was hitting isn't there: did it move a little, or is it gone?
      const k = on[0], m = near(k, t, res * .55, .5), v = m && Math.round(m.t / q) * q; if (m && Math.abs(m.t - v) < w && !near(k, m.t - off, w) && !G.some(o => o !== g && Math.abs(o.t + off - v) < q)) { u = v; moved++; }
      else if (!kinds.some(k => near(k, t, w * 1.3)) && near(k, g.t, w, .8)) { dropped++; continue; }
    }
    const sung = near('sing', g.t, res * .3), there = near('sing', u, res * .3); // a held note follows its word if the word is longer or shorter here
    for (const n of g.n) { let l = n.l; if (l >= res / 2 && sung && there && Math.abs(sung.e - (g.t + l)) < res * .5) { const c = Math.round((there.e - off - sung.e - (u - t)) / q) * q; if (Math.abs(c) >= q && Math.abs(c) <= 2 * res && l + c >= res / 2) l += c; } out.push({ ...n, t: u, l }); }
  }
  // drums that only happen here, if the part being copied plays (nearly) every drum of that kind
  for (const k of ['snare', 'kick']) {
    const all = ev[k].filter(h => h.t >= s.a && h.t < s.z && h.s >= .6); if (all.length < 4 || hitBy[k].length < .7 * all.length) continue; const fr = new Map(); for (const g of hitBy[k]) { const f = g.n.map(n => n.f).join(); fr.set(f, (fr.get(f) || 0) + 1); } const fs = [...fr].sort((x, y) => y[1] - x[1])[0][0].split(',').map(Number), gap = { Expert: .11, Hard: .2, Medium: .36, Easy: .68 }[diff];
    for (const h of ev[k]) { const t = Math.round(h.t / q) * q; if (h.t < a || t >= z || h.s < .8 || Math.abs(h.t - t) > tol(t) || near(k, h.t - off, tol(t) * 1.5)) continue; if (out.some(n => Math.abs(M.sec(n.t) - M.sec(t)) < gap - .012 || t > n.t && t <= n.t + n.l)) continue; for (const f of fs) out.push({ t, f, l: 0 }); added++; }
  }
  const G2 = groupsOf(tidy(out)); G2.forEach((g, i) => { const was = g.n.some(n => n.l), nx = G2[i + 1]; if (was && nx) for (const n of g.n) { const o = exact.find(e => e.f === n.f && e.t === g.t), lim = nx.t - g.t - res / 8; if (o && n.l > o.l && n.l > lim) n.l = Math.max(o.l, lim | 0); } });
  const fit = l => tidy(l.filter(n => n.t >= a && n.t < z).map(n => ({ ...n, l: Math.max(0, Math.min(n.l, z - n.t - res / 8 | 0)) })));
  return { a, z, score: L.score, off, notes: fit(G2.flatMap(g => g.n)), exact: fit(exact), moved, added, dropped };
}
const nameAt = r => { let b = null, m = 0; for (const p of partsOf()) { const o = Math.min(p.z, r.z) - Math.max(p.a, r.a); if (o > m) { m = o; b = p; } } return b ? b.name : 'that area'; };
const others = r => partsOf().filter(p => Math.min(p.z, r.z) - Math.max(p.a, r.a) < .5 * Math.min(p.z - p.a, r.z - r.a));
const LIKE = [.74, .6];
function copyMenu() {
  const box = $('copyTo'); if (!box.hidden) { box.hidden = true; return; } if (!an) return say('Still listening to the song. Try again in a moment.');
  const from = { ...area }, list = others(from).map(p => ({ p, r: lineUp(from, p).score })).filter(x => x.r >= 0).sort((x, y) => y.r - x.r); if (!list.length) return say('There is no other part to copy to. Add one under Song sections first.');
  const h = document.createElement('p'); h.textContent = `Copy ${nameAt(from)} to`; box.replaceChildren(h, ...list.map(({ p, r }) => { const b = document.createElement('button'), n = document.createElement('strong'), s = document.createElement('span'), t = Math.round(M.sec(p.a)); n.textContent = p.name; s.textContent = `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')} · ${r >= LIKE[0] ? 'Sounds the same' : r >= LIKE[1] ? 'A bit alike' : 'Sounds different'}`; if (r >= LIKE[0]) b.className = 'same'; b.append(n, s); b.onclick = () => { box.hidden = true; copyInto(from, p); }; return b; })); box.hidden = false; box.scrollTop = 0;
}
const tally = c => [c.moved && `${c.moved} moved`, c.added && `${c.added} added`, c.dropped && `${c.dropped} left out`].filter(Boolean).join(', ') || 'fits as it is';
function copyInto(from, to) {
  const c = copyPart(from, to), name = nameAt(from); if (!c || !c.exact.length) return say('Those two parts could not be lined up.'); if (src) stop();
  const same = JSON.stringify(c.notes) === JSON.stringify(c.exact), list = [{ name: `${name}, matched`, notes: c.notes, note: tally(c) }]; if (!same) list.push({ name: `${name}, exact copy`, notes: c.exact, note: 'nothing changed' });
  setArea(c.a, c.z); startIdeas(list); $('toast').hidden = true;
}
$('copy').onclick = copyMenu;

function showIdea(i) {
  const d = area.ideas, n = d.list.length + 1; d.i = (i + n) % n; const { a, z } = area, it = d.list[d.i - 1], copy = n => ({ ...n });
  // 0 is always what was there before; the whole visit is one step for Undo
  const put = (D, own, notes) => { D.n = notes ? [...own.filter(n => n.t < a || n.t >= z).map(n => n.t < a && n.t + n.l > a ? { ...n, l: Math.max(0, a - n.t - S.res / 8 | 0) } : copy(n)), ...notes.map(copy)] : own.map(copy); };
  if (d.all) for (const k of DIFFS) { const o = d.all[k]; if (!o.n.length && k !== diff) continue; put(S.d[k], o.n, it && it.all[k]); S.d[k].solo = it ? [...o.solo, { t: a, l: z - a }].sort((x, y) => x.t - y.t) : o.solo.map(copy); }
  else put(cur(), d.own, it && it.notes);
  sel.clear(); refresh(); if (src) { nextG = groups.findIndex(g => g.s > now + .02); if (nextG < 0) nextG = groups.length; } areaUi();
}
// ---------- solos: Clone Hero shows a live percentage and gives bonus points for them ----------
const solosNow = () => cur().solo || [], soloHere = () => area && solosNow().filter(s => s.t < area.z && s.t + s.l > area.a);
function makeSolo() {
  if (!area) return; const old = soloHere(); if (old.length) { change(() => { for (const k of DIFFS) if (S.d[k].solo) S.d[k].solo = S.d[k].solo.filter(s => !(s.t < area.z && s.t + s.l > area.a)); }); areaUi(); return say('Not a solo any more. The notes are still there.', 3500); }
  if (!an) return say('Still listening to the song. Try again in a moment.'); const { a, z } = area, sec = M.sec(z) - M.sec(a); if (sec < 2) return say('Pick a longer area for a solo, a bar or more.');
  const mine = Object.fromEntries(DIFFS.map(k => [k, S.d[k].n.filter(n => n.t >= a && n.t < z)])), list = soloIdeas(an, { pad: S.pad, tempo: S.tempo }, S.res, a, z).map(x => ({ name: x.name, note: `${groupsOf(x.d[diff].n).length} notes`, all: Object.fromEntries(DIFFS.map(k => [k, x.d[k].n])) }));
  if (groupsOf(mine[diff]).length > 3) list.push({ name: 'Your notes, as a solo', note: 'nothing changed', all: mine }); if (!list.length) return say('There is not enough playing there for a solo. Try another area.');
  startIdeas(list, true); if (!src) seek(M.sec(a));
}
$('solo').onclick = makeSolo;
$('soloFind').onclick = () => { if (!an) return; const b = soloSpot(an, { pad: S.pad, tempo: S.tempo }, S.res, solosNow()); if (!b) return say('No room left for another solo.'); if (src) stop(); $('app').dataset.view === undefined || document.querySelector('[data-show=stage]')?.click(); setArea(b.a, b.z); seek(M.sec(b.a)); say('This is where the guitar leads the most. Drag the edges to change it, then press Solo.', 6000); };
function soloUi() { const l = solosNow(); $('soloFind').disabled = !an; $('soloT').textContent = l.length ? `${l.length} solo${l.length > 1 ? 's' : ''} on ${diff}. Tap Solo on the timeline to pick one.` : 'Pick an area on the bottom timeline and press Solo, or let Fret find a spot.'; }

function suggest() {
  if (!area) return; const list = ideasFor(area.a, area.z); if (!list.length) return say(an ? 'Nothing new fits there. Try a longer area.' : 'Still listening to the song. Try again in a moment.');
  startIdeas(list);
}
function startIdeas(list, everywhere) {
  $('copyTo').hidden = true; $('toast').hidden = true; const own = cur().n.map(n => ({ ...n })); remember(); area.ideas = { list, own, ...(everywhere ? { all: Object.fromEntries(DIFFS.map(k => [k, { n: S.d[k].n.map(n => ({ ...n })), solo: (S.d[k].solo || []).map(x => ({ ...x })) }])) } : {}), i: 0, chart: S.charts[S.v], diff, mark: undo[undo.length - 1] }; showIdea(1); if (!src) seek(M.sec(area.a));
}
function closeIdeas() { const d = area && area.ideas; if (!d) return; if (!d.i && undo[undo.length - 1] === d.mark) { undo.pop(); $('undo').disabled = !undo.length; } delete area.ideas; }
// anything else that edits the chart keeps the idea on screen and ends the visit
function checkIdeas() { const d = area && area.ideas; if (d && (undo[undo.length - 1] !== d.mark || S.charts[S.v] !== d.chart || diff !== d.diff)) { delete area.ideas; areaUi(); } }
function areaUi() {
  const d = area && area.ideas; $('area').hidden = !area || !!(tline && tline.moved); if (!area) return; for (const b of $('area').querySelectorAll('[data-ideas]')) b.hidden = !!d !== (b.dataset.ideas === 'on');
  if (d) { $('ideaName').textContent = d.i ? d.list[d.i - 1].name : 'What you had'; $('ideaCount').textContent = d.i ? d.list[d.i - 1].note || `Idea ${d.i} of ${d.list.length}` : 'No change'; }
  { const on = soloHere().length > 0; if ($('solo').dataset.on !== String(on)) { $('solo').dataset.on = on; $('solo').innerHTML = on ? '<span class="wide">Remove solo</span><span class="thin">Unsolo</span>' : 'Solo'; } $('solo').setAttribute('aria-label', on ? 'Remove solo' : 'Make a solo'); } $('areaPlay').textContent = src && looping ? 'Stop' : 'Loop'; $('copy').disabled = $('areaClear').disabled = !cur().n.some(n => n.t >= area.a && n.t < area.z);
}
$('suggest').onclick = suggest; $('ideaPrev').onclick = () => area?.ideas && showIdea(area.ideas.i - 1); $('ideaNext').onclick = () => area?.ideas && showIdea(area.ideas.i + 1);
$('ideaKeep').onclick = () => { const i = area.ideas.i, all = area.ideas.all; looping = false; if (src) stop(); setArea(null); say(i && all ? 'Solo kept on every difficulty. Undo takes it back out.' : i ? 'Kept. Undo brings your old notes back.' : 'Left as it was.', 3000); };
$('areaClose').onclick = () => { if (looping && src) stop(); setArea(null); };
$('areaPlay').onclick = async () => { if (src && looping) { stop(); return; } if (src) stop(); now = M.sec(area.a); looping = true; await play(); areaUi(); };
$('areaClear').onclick = () => { const { a, z } = area; change(() => wipe(cur().n.filter(n => n.t >= a && n.t < z))); say('Cleared that area. Undo brings it back.', 3000); };

// The timeline: tap to jump, drag to pick an area, tap a part's name to pick that part, drag the white line to scrub.
let tline = null;
{
  const at = e => { const r = ov.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }, X = t => M.sec(t) / len() * overviewWidth, sec = x => Math.max(0, Math.min(len(), x / overviewWidth * len())), beat = x => Math.round(M.tick(sec(x)) / S.res) * S.res;
  const label = p => { ox.font = '600 13px "Segoe UI",sans-serif'; return partsOf().find(q => p.y < 19 && p.x >= X(q.a) - 2 && p.x < Math.min(X(q.z), X(q.a) + ox.measureText(q.name).width + 12)); };
  const edge = (p, far) => { if (!area) return null; const l = Math.abs(p.x - X(area.a)), r = Math.abs(p.x - X(area.z)); return Math.min(l, r) > far ? null : l < r ? 'a' : 'z'; };
  ov.addEventListener('contextmenu', e => e.preventDefault());
  ov.addEventListener('pointerdown', e => {
    if (!S || !M || tline) return; const p = at(e);
    if (e.button === 2) { const t = M.tick(sec(p.x)); if (!area || t < area.a || t >= area.z) { const q = partsOf().find(q => t >= q.a && t < q.z), bar = 4 * S.res, b = Math.floor(t / bar) * bar; setArea(q ? q.a : b, q ? q.z : b + 4 * bar); } return; }
    if (e.button) return; try { ov.setPointerCapture(e.pointerId); } catch { }
    const far = e.pointerType === 'mouse' ? 7 : 16, g = edge(p, far); tline = { id: e.pointerId, x: p.x, label: label(p), kind: g ? 'edge' : Math.abs(p.x - now / len() * overviewWidth) <= far ? 'scrub' : 'new', fixed: g ? area[g === 'a' ? 'z' : 'a'] : beat(p.x), moved: false };
  });
  ov.addEventListener('pointermove', e => {
    if (!S || !M) return; const p = at(e); if (!tline) { ov.style.cursor = edge(p, 7) ? 'ew-resize' : 'pointer'; return; } if (e.pointerId !== tline.id) return; if (!tline.moved && Math.abs(p.x - tline.x) < 6) return; tline.moved = true;
    if (tline.kind === 'scrub') return seek(sec(p.x)); const b = beat(p.x); if (b === tline.fixed) return; const a = Math.min(b, tline.fixed), z = Math.max(b, tline.fixed); if (!area || area.a !== a || area.z !== z) setArea(a, z);
  });
  const done = e => { if (!tline || e.pointerId !== tline.id) return; const l = tline, p = at(e); tline = null; if (e.type === 'pointercancel') return areaUi();
    if (!l.moved) { if (l.label) { setArea(l.label.a, l.label.z); seek(M.sec(l.label.a)); } else { const s = sec(p.x), t = M.tick(s), o = solosNow().find(o => t >= o.t && t < o.t + o.l); if (o && !area) setArea(o.t, o.t + o.l); if (area && (t < area.a || t >= area.z)) setArea(null); seek(s); } }
    else if (l.kind !== 'scrub' && area && !src) seek(M.sec(area.a)); areaUi(); };
  ov.addEventListener('pointerup', done); ov.addEventListener('pointercancel', done);
}

// ---------- headphone delay: tap along with clicks to measure it ----------
let cal = null;
$('calOpen').onclick = async () => { stop(); $('cal').hidden = false; $('calT').textContent = 'Put your headphones on, press Start, then tap the big button with every click.'; calBtn('Start'); };
const calBtn = t => $('calTap').textContent = t, calEnd = () => { if (cal) { cal.nodes.forEach(n => { try { n.stop(); } catch { } }); clearTimeout(cal.to); if (!src) hush(false); } cal = null; };
$('calTap').addEventListener('pointerdown', () => { if (cal && cal.on) { cal.hits.push(ac.currentTime - (ac.outputLatency || 0)); $('calT').textContent = `${cal.hits.length} taps`; } });
$('calTap').addEventListener('click', async () => {
  if (cal) return; cal = { on: false, hits: [], nodes: [] }; if (!await ready()) { cal = null; return; } if (!cal) return; const t = ac.currentTime + .8, P = .7, N = 14, g = ac.createGain(); g.gain.value = .9; g.connect(ac.destination); cal.on = true; cal.t = t; calBtn('Tap'); $('calT').textContent = 'Listen for the click, then tap along.';
  for (let i = 0; i < N; i++) { const c = ac.createBufferSource(); c.buffer = clickBuf; c.connect(g); c.start(t + i * P); cal.nodes.push(c); }
  cal.to = setTimeout(() => { const d = cal.hits.map(h => { const k = Math.round((h - t - .2) / P); return [k, h - t - k * P]; }).filter(x => x[0] >= 3 && x[0] < N).map(x => x[1]).sort((a, b) => a - b); cal = null; hush(false); calBtn('Try again');
    const m = d[d.length >> 1]; if (d.length < 6 || d[Math.floor(d.length * .8)] - d[Math.floor(d.length * .2)] > .13) { $('calT').textContent = 'Those taps were too uneven to measure. Try once more, one tap per click.'; return; }
    lag = clampLag(m); try { localStorage.setItem('fret-lag', lag); } catch { } $('calT').textContent = `Done. Taps are now adjusted by ${Math.round(lag * 1000)} ms on this device.`; calUi(); }, (.8 + N * P + .7) * 1000);
});
$('calX').onclick = () => { calEnd(); $('cal').hidden = true; }; $('calZ').onclick = () => { calEnd(); lag = 0; try { localStorage.removeItem('fret-lag'); } catch { } calUi(); $('calT').textContent = 'Adjustment removed.'; calBtn('Start'); };
const calUi = () => { $('calNow').textContent = lag ? `This device is adjusted by ${Math.round(lag * 1000)} ms.` : 'Bluetooth headphones play late. Measure them once so taps land right.'; }; calUi();

// ---------- sending a chart to another device ----------
const pipe = async (u, T) => new Uint8Array(await new Response(new Blob([u]).stream().pipeThrough(new T('deflate-raw'))).arrayBuffer());
async function makeCode() {
  const d = {}; for (const k of DIFFS) { const D = S.d[k], m = marksOf(D); if (D.n.length || m.length) d[k] = { n: D.n.map(n => [n.t, n.f, n.l, (n.h ? 1 : 0) + (n.p ? 2 : 0)]), s: D.sp.map(x => [x.t, x.l]), ...(D.solo && D.solo.length ? { o: D.solo.map(x => [x.t, x.l]) } : {}), m: m.map(x => [x.t, x.l]) }; }
  const u = await pipe(new TextEncoder().encode(JSON.stringify({ v: 1, title: S.title, dur: buf.duration, pad: S.pad, res: S.res, tempo: S.tempo.map(x => [x.t, x.b]), name: S.charts[S.v].name, own: S.charts[S.v].own ? 1 : 0, d })), CompressionStream); let b = ''; for (let i = 0; i < u.length; i += 4096) b += String.fromCharCode(...u.subarray(i, i + 4096)); return 'FRET1:' + btoa(b).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
async function readCode(txt) {
  const m = txt.replace(/\s+/g, '').match(/FRET1:([\w-]+)/); if (!m) throw new Error('That is not a chart code. It should start with FRET1.'); let j;
  try { j = JSON.parse(new TextDecoder().decode(await pipe(Uint8Array.from(atob(m[1].replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)), DecompressionStream))); } catch { throw new Error('That code is cut off or damaged. Copy the whole thing and try again.'); }
  const num = (x, a, b) => { x = +x; if (!(x >= a && x <= b)) throw new Error('That code has a chart Fret can’t read.'); return x; }, big = 1e8, list = x => Array.isArray(x) ? x.slice(0, 20000) : [];
  if (Math.abs(num(j.dur, 0, 1e5) - buf.duration) > 1) throw new Error(`That chart is for ${j.title ? '“' + String(j.title).slice(0, 60) + '”' : 'another song'}. Add the same song file here first, then paste the code.`);
  const res = num(j.res, 24, 9600), T = list(j.tempo).map(x => ({ t: num(x[0], 0, big), b: num(x[1], 10, 1000) })); if (!T.length || T[0].t) throw new Error('That code has a chart Fret can’t read.'); const O = new TempoMap(T, res), pad = num(j.pad, -1e4, 1e4);
  const same = res === S.res && Math.abs(pad - S.pad) < .0005 && JSON.stringify(T) === JSON.stringify(S.tempo.map(x => ({ t: x.t, b: x.b }))), q = S.res / 12, mv = t => { if (same) return t; const x = M.tick(O.sec(t) - pad + S.pad), k = Math.round(x / q) * q; return Math.max(0, Math.round(Math.abs(M.sec(k) - M.sec(x)) < .02 ? k : x)); };
  const d = empty(), span = (t, l) => { t = num(t, 0, big); l = num(l, 0, big); const a = mv(t); return [a, l ? Math.max(0, mv(t + l) - a) : 0]; };
  for (const k of DIFFS) { const D = j.d && j.d[k]; if (!D) continue; d[k].n = list(D.n).map(x => { const [t, l] = span(x[0], x[2]), f = num(x[1], 0, 7); if (f !== 7 && f !== Math.floor(Math.min(f, 4))) throw new Error('That code has a chart Fret can’t read.'); return { t, f, l, ...(x[3] & 1 ? { h: 1 } : {}), ...(x[3] & 2 ? { p: 1 } : {}) }; }); d[k].sp = list(D.s).map(x => { const [t, l] = span(x[0], x[1]); return { t, l }; }); if (D.o) d[k].solo = list(D.o).map(x => { const [t, l] = span(x[0], x[1]); return { t, l }; }); d[k].m = list(D.m).map(x => { const [t, l] = span(x[0], x[1]); return { t, f: 9, l }; }); }
  stop(); let n; const nm = String(j.name || 'Chart').replace(/[\x00-\x1f]/g, '').slice(0, 40) + ' (sent)'; change(() => { n = newChart(nm, d, j.own); const has = k => S.d[k].n.length || marksOf(S.d[k]).length; if (!has(diff)) $('lvl').value = diff = DIFFS.find(has) || diff; }); firstNote(); return n;
}
$('send').onclick = async () => { try { $('code').value = await makeCode(); $('codeCopy').hidden = false; $('code').focus(); $('code').select(); say('Code ready. Press Copy, then paste it in a message.'); } catch (e) { say('Could not make a code: ' + (e.message || e)); } };
$('codeCopy').onclick = () => { const ok = () => say('Copied. Paste it in a message.'); $('code').focus(); $('code').select(); const old = () => { try { document.execCommand('copy') ? ok() : say('Press and hold the code, then choose Copy.'); } catch { say('Press and hold the code, then choose Copy.'); } }; try { navigator.clipboard.writeText($('code').value).then(ok, old); } catch { old(); } };
$('receive').onclick = async () => { if (!buf || !$('code').value.trim()) return say('Paste a chart code in the box first'); try { const n = await readCode($('code').value); $('code').value = ''; $('codeCopy').hidden = true; say(`Added “${n}”. Your other charts are still there.`); } catch (e) { say(e.message || 'That code could not be read.', 7000); } };

// ---------- several charts for one song, and building all levels from the taps ----------
function newChart(name, d, own) { const k = S.charts.map(c => c.name); let n = name, i = 2; while (k.includes(n)) n = name.replace(/ \d+$/, '') + ' ' + i++; S.charts.push({ name: n, d, ...(own ? { own: 1 } : {}) }); S.v = S.charts.length - 1; sel.clear(); return n; }
function chartUi() {
  $('charts').replaceChildren(...S.charts.map((c, i) => { const o = document.createElement('option'); o.value = i; o.textContent = c.name; return o; })); $('charts').value = S.v; $('chartDel').disabled = S.charts.length < 2;
  const L = rhythm(); $('build').disabled = !L.list.length || !an; $('buildT').textContent = L.list.length ? `Uses your ${L.text}. Makes a new chart, so this one stays as it is.` : 'Tap a rhythm first, then this turns it into every difficulty.';
}
function rhythm() { // taps come first; in a chart started blank, the notes already placed are part of the rhythm too
  const m = marks(), own = S.charts[S.v].own, a = new Map(); if (!m.length || own) for (const g of groupsOf(cur().n)) a.set(g.t, { t: g.t, l: Math.max(...g.n.map(n => n.l)), fs: g.n.map(n => n.f) }); for (const k of m) if (!a.has(k.t)) a.set(k.t, { t: k.t, l: k.l });
  return { list: [...a.values()].sort((x, y) => x.t - y.t), text: m.length && a.size === m.length ? `${m.length} tap${m.length > 1 ? 's' : ''} on ${diff}` : m.length ? `${a.size} taps and notes on ${diff}` : `${a.size} notes on ${diff}` };
}
$('charts').onchange = () => { stop(); S.v = +$('charts').value; sel.clear(); const has = d => S.d[d].n.length || marksOf(S.d[d]).length; if (!has(diff)) $('lvl').value = diff = DIFFS.find(has) || diff; refresh(); };
$('chartNew').onclick = () => { stop(); let n; change(() => n = newChart('Blank 1', empty(), true)); say(`${n} is ready. Your other charts are still in the list.`); };
$('chartDel').onclick = () => { stop(); const n = S.charts[S.v].name; change(() => { S.charts.splice(S.v, 1); S.v = Math.max(0, S.v - 1); sel.clear(); }); say(`${n} deleted. Undo brings it back.`); };
$('build').onclick = () => {
  const L = rhythm(), lv = $('lvl').value; if (!L.list.length || !an) return; stop(); let n;
  const g = { pad: S.pad, tempo: S.tempo }, y = styles[stylePick], b = buildFromRhythm(L.list, lv, an, g, S.res, { ...opts(), extend: $('extend').checked, style: y });
  if (y) { // the rhythm stays exactly as tapped; frets, chords and holds come from the saved chart, except where the player already chose frets
    const w = applyStyle(y, b.d, an, g, S.res, true); if (w) for (const d of DIFFS) { const keep = b.d[d].n.filter(n => b.set.has(n.t)); b.d[d].n = tidy([...keep, ...w.d[d].n.filter(n => !b.set.has(n.t))]); b.d[d].sp = starPower(b.d[d].n, S.res); }
  }
  change(() => { n = newChart('From taps 1', b.d); if (!S.events.some(e => e.x.startsWith('section '))) S.events.push(...b.sections); diff = lv; });
  say(`${n}: ${[...DIFFS].reverse().map(d => `${d} ${groupsOf(S.d[d].n).length}`).join(', ')} notes. ${lv} is your rhythm${y ? `, played like “${stylePick}”` : ''}.`, 8000);
};

// ---------- learning the player's style ----------
let styles = {}, stylePick = null; // styles: from charts the player saved on purpose, by name, kept in this browser; stylePick: the one in use, or null
try { stylePick = localStorage.getItem('fret-style') || null; } catch { }
function pickStyle(k) { stylePick = k && styles[k] ? k : null; try { stylePick ? localStorage.setItem('fret-style', stylePick) : localStorage.removeItem('fret-style'); } catch { } ui(); }
function styleUi() {
  const names = Object.keys(styles).reverse(), fill = (sel, none) => { const o = (v, t) => { const e = document.createElement('option'); e.value = v; e.textContent = t; return e; }; sel.replaceChildren(o('', none), ...names.map(k => o(k, k))); sel.value = stylePick || ''; };
  if (stylePick && !styles[stylePick]) stylePick = null; fill($('styleSrc'), names.length ? 'Choose a saved chart' : 'Nothing saved yet'); fill($('buildStyle'), 'Let Fret decide');
  const n = groupsOf(cur().n).length; $('styleSave').disabled = !an || n < 24; $('styleName').placeholder = styleName(); $('styleSrc').disabled = $('buildStyle').disabled = !names.length; $('restyle').disabled = !an || !stylePick || !cur().n.length; $('styleNew').disabled = !an || !stylePick; $('forget').hidden = !stylePick;
  $('styleT').textContent = !an ? 'Still listening to the song. This is ready in a moment.' : stylePick ? `Restyling makes a copy of ${S.charts[S.v].name} with the same timing, except where a new hold takes over.` : 'Open a chart you really like, in any song, and save it above. Fret only learns from charts you save.';
  $('styleSaveT').textContent = an && n < 24 ? `This chart needs at least 24 notes on ${diff} before it can be saved.` : `Learns the frets, chords, holds and which instruments you follow from ${S.charts[S.v].name} (${diff}).`;
}
const styleName = () => songKey() + (S.charts.length > 1 ? ', ' + S.charts[S.v].name : '');
$('styleSave').onclick = () => {
  if (!an) return; const k = $('styleName').value.trim().slice(0, 60) || styleName(), had = !!styles[k], y = learnStyle(cur().n, an, { pad: S.pad, tempo: S.tempo }, S.res); delete styles[k]; styles[k] = y; const ks = Object.keys(styles); while (ks.length > 40) delete styles[ks.shift()];
  put('styles', styles); $('styleName').value = ''; pickStyle(k); say(`${had ? 'Updated' : 'Saved'} “${k}”. Build from my taps will use it too.`, 5000);
};
const songKey = () => (S.title.trim() || 'Untitled');
function useStyle(whole) {
  if (!an) return; stop(); const y = styles[stylePick]; if (!y) return; const g = { pad: S.pad, tempo: S.tempo }, src = S.charts[S.v].name, r = whole ? chartLike(y, an, g, S.res) : applyStyle(y, S.d, an, g, S.res); if (!r) return say('There was not enough in the song to build from. Try another saved chart.');
  let n; const from = stylePick; change(() => { n = newChart(whole ? 'My style 1' : src.replace(/ in my style( \d+)?$/, '') + ' in my style', r.d); }); const h = groupsOf(cur().n).filter(g => g.n.some(n => n.l)).length;
  say(`${n}: ${groups.length} notes on ${diff}, ${h} held, learned from ${from}.`, 8000);
}
$('styleSrc').onchange = () => pickStyle($('styleSrc').value); $('buildStyle').onchange = () => pickStyle($('buildStyle').value); $('restyle').onclick = () => useStyle(false); $('styleNew').onclick = () => useStyle(true);
$('forget').onclick = () => { const k = stylePick; if (!k) return; delete styles[k]; put('styles', styles); pickStyle(null); say(`Forgot “${k}”.`); };

// ---------- buttons ----------
$('diffs').innerHTML = [...DIFFS].reverse().map(d => `<button role="tab" data-d="${d}">${d}</button>`).join('');
$('diffs').onclick = e => { const d = e.target.dataset.d; if (d) { diff = d; $('lvl').value = d; sel.clear(); refresh(); if (src) { nextG = groups.findIndex(g => g.s > now + .02); if (nextG < 0) nextG = groups.length; } } };
$('bars').onclick = () => { tool = tool === 'bar' ? 'draw' : 'bar'; ghost = null; sel.clear(); if (tool === 'bar') say('Tap the board to add a white bar. Drag one to move it, double-tap to delete it.', 5000); ui(); draw(); };
$('tools').onclick = e => { const t = e.target.closest('button')?.dataset.tool; if (t) { tool = t; ui(); draw(); } }; $('follow').onclick = e => { const f = e.target.dataset.f, w = settings.follow; if (f) { if (w[f] && Object.values(w).filter(Boolean).length === 1) return say('Leave at least one on.', 2000); w[f] = !w[f]; ui(); } };
$('play').onclick = () => src ? stop() : play(); $('undo').onclick = () => travel(undo, redo); $('redo').onclick = () => travel(redo, undo); $('del').onclick = drop;
const flag = k => { const ts = new Set([...sel].map(n => n.t)), g = cur().n.filter(n => ts.has(n.t)), on = !g.every(n => n[k]); change(() => g.forEach(n => { if (k === 'h') n.h ? delete n.h : n.h = 1; else on ? n.p = 1 : delete n.p; })); };
$('force').onclick = () => flag('h'); $('tap').onclick = () => flag('p');
$('star').onclick = () => { const t = [...sel].map(n => n.t), a = Math.min(...t), z = Math.max(...t) + S.res / 8 | 0, D = cur(), over = D.sp.filter(s => s.t <= z && s.t + s.l >= a); change(() => { D.sp = D.sp.filter(s => !over.includes(s)); if (!over.length) D.sp.push({ t: a, l: z - a }); D.sp.sort((x, y) => x.t - y.t); }); say(over.length ? 'Star power removed there' : 'Star power added over those notes', 2000); };
const withMarks = d => { for (const k in d) { d[k].m = marksOf(S.d[k]); if (S.d[k].solo) d[k].solo = S.d[k].solo; S.d[k] = d[k]; } };
// Easier / Harder change only the open difficulty. `was` remembers each one as it was before the first press, for Reset.
function level(up) {
  const from = [], C = S.charts[S.v], n0 = groupsOf(cur().n).length; if (!n0) return; if (C.was && C.was[diff]) from.push(C.was[diff].n); // coming back up: the notes that were there first
  if (up) { for (const d of [...DIFFS].filter(d => R4[d] > R4[diff]).sort((a, b) => R4[a] - R4[b])) if (S.d[d].n.length) from.push(S.d[d].n); if (an) { const g = { pad: S.pad, tempo: S.tempo }; for (const density of [opts().density, 1]) from.push(autoChart(an, g, S.res, { ...opts(), density, taps: false }).d.Expert.n); } else if (diff === 'Expert') return say('Still listening to the song. Try again in a moment.'); }
  const D = relevel(cur(), up, { M, res: S.res, level: diff, more: from, an, pad: S.pad }); if (!D) return say(up ? `There is nothing left in the song to add to ${diff}.` : `${diff} is as easy as it gets.`);
  change(() => { const c = S.charts[S.v]; c.was = c.was || {}; if (!c.was[diff]) c.was[diff] = { n: cur().n.map(n => ({ ...n })), sp: cur().sp.map(x => ({ ...x })) }; cur().n = D.n; sel.clear(); }); resync();
  const n1 = groupsOf(cur().n).length; say(`${diff} is ${up ? 'harder' : 'easier'}: ${n1 === n0 ? (up ? 'more' : 'fewer') + ' chords, same notes' : `${n0} to ${n1} notes`}`, 2500);
}
const R4 = { Easy: 0, Medium: 1, Hard: 2, Expert: 3 }, resync = () => { if (src) { nextG = groups.findIndex(g => g.s > now + .02); if (nextG < 0) nextG = groups.length; } };
$('harderB').onclick = () => level(true); $('easierB').onclick = () => level(false);
$('levelReset').onclick = () => { const w = S.charts[S.v].was; if (!w) return; const l = [...DIFFS].filter(d => w[d]).sort((a, b) => R4[a] - R4[b]); change(() => { for (const d of l) { S.d[d].n = w[d].n; S.d[d].sp = w[d].sp; } delete S.charts[S.v].was; sel.clear(); }); resync(); say(`${l.join(', ').replace(/, ([^,]*)$/, ' and $1')} ${l.length > 1 ? 'are' : 'is'} back to how ${l.length > 1 ? 'they were' : 'it was'}.`, 4000); };
$('derive').onclick = () => { change(() => { withMarks(easier(S.d.Expert, M, S.res)); delete S.charts[S.v].was; }); say('Hard, Medium and Easy now follow your Expert chart'); };
const opts = () => ({ follow: settings.follow, density: $('density').value / 100, holds: +$('holds').value, taps: $('taps').checked });
$('auto').onclick = () => { if (!an) return; stop(); change(() => { const r = autoChart(an, { pad: S.pad, tempo: S.tempo }, S.res, opts()); withMarks(r.d); delete S.charts[S.v].own; delete S.charts[S.v].was; if (!S.events.some(e => e.x.startsWith('section '))) S.events.push(...r.sections); sel.clear(); }); say(`New chart: ${groups.length} notes and chords on ${diff}`); };
// change the grid under the music: every note keeps its place in time
function regrid(tempo) { const o = M, n = new TempoMap(tempo, S.res), q = S.res / 12, mv = t => { const x = n.tick(o.sec(t)), r = Math.round(x / q) * q; return Math.round(Math.abs(r - x) < 5 ? r : x); };
  for (const C of S.charts) for (const d of DIFFS) { for (const x of C.d[d].n) { const e = x.l ? mv(x.t + x.l) : 0; x.t = mv(x.t); x.l = e ? Math.max(0, e - x.t) : 0; } for (const x of [...C.d[d].sp, ...(C.d[d].solo || [])]) { const e = mv(x.t + x.l); x.t = mv(x.t); x.l = e - x.t; } for (const x of marksOf(C.d[d])) { const e = x.l ? mv(x.t + x.l) : 0; x.t = mv(x.t); x.l = e ? Math.max(0, e - x.t) : 0; } }
  for (const e of S.events) e.t = mv(e.t); for (const k in S.raw) S.raw[k] = S.raw[k].map(l => l.replace(/^(\d+)(\s*=)/, (_, a, b) => mv(+a) + b)); S.ts.forEach((t, i) => { if (i) t.t = mv(t.t); }); S.tempo = tempo; }
$('half').onclick = () => change(() => regrid(S.tempo.map(x => ({ t: x.t / 2, b: r3(x.b / 2) })))); $('dbl').onclick = () => change(() => regrid(S.tempo.map(x => ({ t: x.t * 2, b: r3(x.b * 2) }))));
$('bpm').onchange = () => { const b = +$('bpm').value; if (!(b >= 20 && b <= 400) || S.tempo.length === 1 && b === S.tempo[0].b) return ui(); const first = S.pad; change(() => { const bar = 4 * S.res, one = Math.round(M.tick(first) / bar) * bar, sec = M.sec(one); regrid([{ t: 0, b: r3(b) }]); const k = Math.max(1, Math.round(sec / (240 / b))), d = k * 240 / b - sec; S.pad += d; const add = Math.round(d * b / 60 * S.res); if (add) moveAll(add); }); say('BPM set. Press “Chart it again” to re-place the auto notes on the new beat.'); };
function moveAll(d) { const f = t => Math.max(0, t + d); for (const C of S.charts) for (const k of DIFFS) { C.d[k].n.forEach(n => n.t = f(n.t)); C.d[k].sp.forEach(n => n.t = f(n.t)); (C.d[k].solo || []).forEach(n => n.t = f(n.t)); marksOf(C.d[k]).forEach(n => n.t = f(n.t)); } S.events.forEach(e => e.t = f(e.t)); for (const k in S.raw) S.raw[k] = S.raw[k].map(l => l.replace(/^(\d+)(\s*=)/, (_, a, b) => f(+a) + b)); S.tempo.forEach((t, i) => { if (i) t.t = f(t.t); }); S.ts.forEach((t, i) => { if (i) t.t = f(t.t); }); }
// moving the bar line = one more (or fewer) beat of lead-in
function shiftBar(d) { const at = now - S.pad; change(() => { const q = 60 / S.tempo[0].b; let n = d; if (S.pad + n * q < 0.5) n += 4; S.pad += n * q; moveAll(n * S.res); }); seek(at + S.pad); }
$('beatL').onclick = () => shiftBar(1); $('beatR').onclick = () => shiftBar(-1);
const nudge = ms => { change(() => S.pad -= ms / 1000); say(`All notes moved ${Math.abs(ms)} ms ${ms < 0 ? 'earlier' : 'later'}`, 1500); }; $('early').onclick = () => nudge(-5); $('late').onclick = () => nudge(5);
$('secA').onclick = () => { const b = 4 * S.res, t = Math.round(M.tick(now) / S.res) * S.res, v = $('secN').value.trim().replace(/"/g, "'"), near = S.events.filter(e => e.x.startsWith('section ') && Math.abs(e.t - t) < b / 2); if (!v && !near.length) return say('Type a name first, or move the line onto a section to remove it'); change(() => { S.events = S.events.filter(e => !near.includes(e)); if (v) S.events.push({ t: near.length ? near[0].t : t, x: 'section ' + v }); }); };
$('zoom').oninput = () => { zoom = +$('zoom').value; draw(); }; $('vol').oninput = $('clap').oninput = levels; $('speed').onchange = () => { if (src) { stop(); play(); } }; $('snap').onchange = draw;
for (const i of ['title', 'artist']) $(i).oninput = () => { S[i] = $(i).value; keep(); };
document.querySelectorAll('button,select,input[type=range],input[type=checkbox]').forEach(b => b.addEventListener(b.tagName === 'BUTTON' ? 'click' : 'change', e => { if (e.detail || b.tagName !== 'BUTTON') b.blur(); }));

// ---------- opening ----------
// Some MP3s carry a big cover picture or stray bytes up front that iPhones refuse: find where the sound itself starts.
function bareMp3(ab) {
  const u = new Uint8Array(ab); let i = 0; while (u[i] === 73 && u[i + 1] === 68 && u[i + 2] === 51) i += 10 + (u[i + 6] << 21 | u[i + 7] << 14 | u[i + 8] << 7 | u[i + 9]) + (u[i + 5] & 16 ? 10 : 0);
  const size = p => { if (u[p] !== 255 || (u[p + 1] & 230) !== 226) return 0; const v1 = (u[p + 1] & 24) === 24, br = [0, ...(v1 ? [32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320] : [8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160])][u[p + 2] >> 4], sr = [44100, 48000, 32000][u[p + 2] >> 2 & 3] / (v1 ? 1 : (u[p + 1] & 24) === 16 ? 2 : 4); return br && sr ? Math.floor((v1 ? 144000 : 72000) * br / sr) + (u[p + 2] >> 1 & 1) : 0; };
  for (const e = Math.min(u.length - 4, i + 300000); i < e; i++) { const a = size(i), b = a && size(i + a); if (b && size(i + a + b)) return ab.slice(i); } return null;
}
async function decode(blob) { const c = new OfflineAudioContext(2, 1, 44100); try { return await c.decodeAudioData(await blob.arrayBuffer()); } catch { try { const x = bareMp3(await blob.arrayBuffer()); if (x) return await c.decodeAudioData(x); } catch { } throw new Error('This browser could not read the sound in that file. Try an MP3, OGG or WAV.'); } }
function outline(b) { const r = 200, n = Math.ceil(b.duration * r), p = new Float32Array(n), k = b.sampleRate / r, a = b.getChannelData(0), z = b.getChannelData(b.numberOfChannels - 1); let m = 0; for (let i = 0; i < n; i++) { let v = 0; for (let j = Math.floor(i * k), e = Math.min(a.length, Math.floor((i + 1) * k)); j < e; j += 3) v = Math.max(v, Math.abs(a[j] + z[j]) / 2); p[i] = v; m = Math.max(m, v); } if (m) for (let i = 0; i < n; i++) p[i] /= m; return { r, p }; }
let job = 0;
async function listen(b, show) {
  const o = new OfflineAudioContext(2, Math.ceil(b.duration * 22050), 22050), s = o.createBufferSource(); s.buffer = b; s.connect(o.destination); s.start(); const r = await o.startRendering(), L = r.getChannelData(0).slice(), R = r.getChannelData(1).slice();
  return new Promise((ok, no) => { const w = new Worker('dsp.js?v=14'); w.onerror = e => { w.terminate(); no(new Error('The auto-charter could not start. ' + (e.message || ''))); }; w.onmessage = e => { const d = e.data; if (d.error) { w.terminate(); no(new Error(d.error)); } else if (d.done) { w.terminate(); ok(d.done); } else if (show) busy(d.m, d.p); }; w.postMessage({ L, R }, [L.buffer, R.buffer]); });
}
const empty = () => Object.fromEntries(DIFFS.map(d => [d, { n: [], sp: [], m: [] }]));
// A song can hold several charts. S.d is always the open one.
const blank = () => Object.defineProperty({ title: '', artist: '', charter: '', res: 192, pad: 0, tempo: [{ t: 0, b: 120 }], ts: [{ t: 0, n: 4 }], events: [], charts: [{ name: 'Chart 1', d: empty() }], v: 0, raw: {} }, 'd', { get() { return this.charts[this.v].d; }, set(d) { this.charts[this.v].d = d; } });
function reset() { area = null; ear = null; $('copyTo').hidden = true; looping = false; $('lvl').value = 'Expert'; undo = []; redo = []; sel.clear(); now = 0; an = null; diff = 'Expert'; }
function firstNote() { const g = groups[0]; seek(g ? Math.max(0, g.s - .15) : 0); }
async function newSong(blob, name, b, demo) {
  const id = ++job; stop(); busy('Opening the song', 0);
  try { b = b || await decode(blob); if (b.duration < 5) throw new Error('That file is only ' + b.duration.toFixed(1) + ' seconds long, so there is nothing to chart.'); { const d = b.getChannelData(0); let m = 0; for (let i = 0; i < d.length; i += 11) m = Math.max(m, Math.abs(d[i])); if (m < 1e-3) throw new Error('That file is silent. Check the export and try again.'); }
    const a = await listen(b, true); if (id !== job) return; busy('Writing the notes', 1); shelve(); reset(); buf = b; song = demo ? null : { blob, name }; an = a; isDemo = !!demo; extras = []; ini = null; audioAsIs = false; waves = outline(b); S = blank(); if (window.whamNew) whamNew();
    const base = name.replace(/\.[^.]+$/, '').replace(/^[0-9a-f]{8}-/, '').replace(/_/g, ' '), m = base.match(/^(.+?)\s+-\s+(.+)$/); S.title = m ? m[2] : base; S.artist = m ? m[1] : ''; const g = buildGrid(a, S.res); S.pad = g.pad; S.tempo = g.tempo; const r = autoChart(a, g, S.res, opts()); S.d = r.d; S.events = r.sections; refresh(); firstNote(); songsUi(); if (!demo) { keepSong(); say(`Charted at ${S.tempo.length > 1 ? 'about ' : ''}${Math.round(a.bpm * 10) / 10} BPM. Press play and check how it feels.`, 6000); }
  } finally { if (id === job) busy(null); }
}
async function openChart(txt, ablob, aname, rest, iniT) {
  const id = ++job; stop(); busy('Opening the chart', 0);
  try { const s = readChart(txt), b = await whamMix(await decode(ablob), rest, iniT); if (id !== job) return; shelve(); reset(); S = Object.assign(blank(), s); S.pad = -(s.offset || 0); buf = b; song = { blob: ablob, name: aname }; isDemo = false; extras = rest; ini = iniT; audioAsIs = /\.(ogg|opus|mp3|wav)$/i.test(aname) && !S.pad; S.pad0 = S.pad; whamRead(); waves = outline(b); if (ini) { const g = k => (ini.match(new RegExp('^\\s*' + k + '\\s*=\\s*(.*)$', 'mi')) || [])[1]; S.title = (g('name') || S.title).trim(); S.artist = (g('artist') || S.artist).trim(); } diff = DIFFS.find(d => S.d[d].n.length) || 'Expert'; refresh(); firstNote(); keepSong(); say(`Added “${S.title || 'Untitled'}” to your songs. Changes save in this browser as you go.`, 6000);
  } finally { if (id === job) busy(null); }
  const a = await listen(buf, false).catch(() => null); if (id === job && a) { an = a; ui(); draw(); }
}
const isA = f => /^(audio|video)\//.test(f.type) || /\.(mp3|ogg|opus|wav|flac|m4a|aac|mp4|webm|mov|mkv)$/i.test(f.name);
async function take(list) {
  try { let fs = [...list]; if (!fs.length) return; if (fs.length === 1 && /^image\//.test(fs[0].type) && typeof hwOpenFile === 'function') { document.querySelector('[data-show=inspector]').click(); document.querySelector('[data-pane=highway]').click(); return hwOpenFile(fs[0]); } const z = fs.find(f => /\.zip$/i.test(f.name)); if (z) fs = await readZip(z);
    const ch = fs.find(f => /\.chart$/i.test(f.name)), pick = fs.filter(isA).sort((a, b) => /^song\./i.test(b.name) - /^song\./i.test(a.name) || /\.(mp4|webm|mov|mkv)$/i.test(a.name) - /\.(mp4|webm|mov|mkv)$/i.test(b.name)), a = pick[0] || (fs.length === 1 && !/\.(chart|ini|mid|zip|txt|html?|png|jpe?g|heic|pdf)$/i.test(fs[0].name) && !/^image\//.test(fs[0].type) ? fs[0] : undefined), it = fs.find(f => /\.ini$/i.test(f.name));
    if (ch) { const x = a || song && !isDemo && Object.assign(new File([song.blob], song.name)); if (!x) throw new Error('Pick the .chart and its song file together, or the whole zip.'); await openChart(await ch.text(), x, x.name, fs.filter(f => f !== ch && f !== a && f !== it && !/\.html?$/i.test(f.name)), it ? await it.text() : null); }
    else if (a) await newSong(a, a.name); else throw new Error(fs.some(f => /\.mid$/i.test(f.name)) ? 'This editor reads .chart files, not .mid charts yet.' : 'No song found in that. Try an MP3, OGG, WAV or a chart zip.');
  } catch (e) { busy(null); say(e.message || 'That file could not be opened.', 8000); }
}
// iPhones and iPads grey out good songs when the list names types they don't know, so touch screens may pick anything.
const anyFile = $('file').accept, choose = types => { const f = $('file'); f.value = ''; if (navigator.maxTouchPoints > 0) f.removeAttribute('accept'); else f.accept = types; f.click(); };
$('open').onclick = () => choose(anyFile); $('file').onchange = e => take(e.target.files);
let depth = 0; addEventListener('dragenter', e => { e.preventDefault(); depth++; $('drop').hidden = false; }); addEventListener('dragover', e => e.preventDefault()); addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; $('drop').hidden = true; } }); addEventListener('drop', e => { e.preventDefault(); depth = 0; $('drop').hidden = true; take(e.dataTransfer.files); });

// ---------- saving ----------
let dl = null; if (window.claude && claude.use) claude.use('downloads').then(d => dl = d).catch(() => { });
async function folder(progress) {
  const W = whamPlan(), as = audioAsIs && Math.abs(S.pad) < 1e-6, same = as && !W.remix && (W.own || !W.make || W.add), stem = !same && W.make && !W.add, enc = new TextEncoder(), out = []; let name, data, lead = null;
  if (same) { name = 'song.' + song.name.split('.').pop().toLowerCase(); data = new Uint8Array(await song.blob.arrayBuffer()); }
  else { const n = Math.ceil((buf.duration + S.pad) * 48000), o = new OfflineAudioContext(2, n, 48000), s = o.createBufferSource(); s.buffer = buf; s.connect(o.destination); if (S.pad >= 0) s.start(S.pad); else s.start(0, -S.pad); const r = await o.startRendering(), k = stem ? .4 : 1, put = async (b, n, from) => { const d = await opusBytes(b, p => progress(from + p * (stem ? .3 : 1))); return d ? { name: n + '.opus', data: d } : { name: n + '.wav', data: wavBytes(b) }; }; if (stem) { const g = await whamStems(r, p => progress(p * k)); lead = await put(g, 'guitar', .4); } ({ name, data } = await put(r, 'song', stem ? .7 : 0)); }
  if (W.add && W.make) { const g = await whamGuitar(p => progress(p * .7)), d = await opusBytes(g, p => progress(.7 + p * .3)); lead = d ? { name: 'guitar.opus', data: d } : { name: 'guitar.wav', data: wavBytes(g) }; }
  const title = S.title.trim() || 'Untitled', artist = S.artist.trim() || 'Unknown Artist', dir = `${artist} - ${title}`.replace(/[\\/:*?"<>|\x00-\x1f]/g, '').replace(/\.+$/, '').trim().slice(0, 100);
  const g = groupsOf(S.d.Expert.n), nps = g.length > 1 ? g.length / Math.max(1, M.sec(g[g.length - 1].t) - M.sec(g[0].t)) : 0, set = { name: title, artist, song_length: Math.round(len() * 1000), diff_guitar: Math.max(0, Math.min(6, Math.round(nps * 1.1))) }; let T = ini && /\[song\]/i.test(ini) ? ini : '[song]\r\ncharter = \r\ngenre = \r\nyear = \r\ndelay = 0\r\n';
  if (S.pad && extras.some(f => /^video\./i.test(f.name))) { const v = +((ini || '').match(/^\s*video_start_time\s*=\s*(-?\d+)/mi) || [])[1] || 0; set.video_start_time = Math.round(v - S.pad * 1000); }
  T = T.replace(/^\s*fret_whammy\s*=.*\r?\n?/mi, ''); if (lead) set.fret_whammy = W.mark; if (ini) delete set.diff_guitar; for (const [k, v] of Object.entries(set)) { const re = new RegExp('^\\s*' + k + '\\s*=.*$', 'mi'); T = re.test(T) ? T.replace(re, () => `${k} = ${v}`) : T.replace(/\[song\][^\n]*\n/i, m => m + `${k} = ${v}\r\n`); }
  out.push({ name: dir + '/notes.chart', data: enc.encode(writeChart({ ...S, d: S.d, title, artist }, name, lead && lead.name)) }, { name: dir + '/song.ini', data: enc.encode(T) }, { name: dir + '/' + name, data }); if (lead) out.push({ name: dir + '/' + lead.name, data: lead.data }); const road = S.hw && typeof highwayFile === 'function' ? await highwayFile() : null; if (road) out.push({ name: dir + '/' + road.name, data: road.data });
  for (const f of extras) if ((!/^song\./i.test(f.name) || !isA(f)) && !(road && /^highway\./i.test(f.name)) && (same && !W.mine || !W.stems(f))) out.push({ name: dir + '/' + f.name, data: new Uint8Array(await f.arrayBuffer()) }); return { dir, zip: makeZip(out) };
}
$('save').onclick = async () => {
  if (!S || !buf) return; if (!Object.values(S.d).some(d => d.n.length)) return say('Add some notes first'); stop(); busy('Packing the song folder', 0);
  try { const f = await folder(p => busy('Packing the song folder', p)); busy(null); if (dl) await dl.save({ filename: f.dir + '.zip', data: f.zip }); else if (!window.claude) { const a = document.createElement('a'); a.href = URL.createObjectURL(f.zip); a.download = f.dir + '.zip'; a.click(); } else throw { code: 'unavailable' };
    { const w = DIFFS.reduce((s, d) => s + marksOf(S.d[d]).length, 0); say('Saved. Unzip it into your Clone Hero Songs folder, then scan songs in the game.' + (S.charts.length > 1 ? ` This was “${S.charts[S.v].name}”.` : '') + (w ? ` ${w} tap${w > 1 ? 's' : ''} without a fret yet ${w > 1 ? 'were' : 'was'} left out.` : '') + (window.whamPlan && whamPlan().wait ? ' The whammy guitar is not in it yet: press Pull out the guitar under Extras first.' : ''), 8000); }
  } catch (e) { busy(null); if (e && e.code === 'declined') return; say(e && e.code ? 'This device can’t save the zip here. Use “Send to another device” in the side panel instead.' : 'Saving failed: ' + (e.message || e), 8000); }
};

// ---------- keep the project in this browser ----------
let db = null; const idb = new Promise(r => { try { const q = indexedDB.open('fret', 1); q.onupgradeneeded = () => q.result.createObjectStore('k'); q.onsuccess = () => r(db = q.result); q.onerror = q.onblocked = () => r(null); } catch { r(null); } });
// Library: 'lib' lists the songs; each one has its charts under p:<id> and its files under s:<id>.
let lib = [], sid = null, fullT = 0;
const full = () => { if (Date.now() - fullT > 20000) { fullT = Date.now(); say('This browser is out of room, so the last change may not be saved here. Export for Clone Hero to keep a copy, or remove a song you’re done with.', 10000); } };
const put = (k, v) => { try { if (!db) return; const t = db.transaction('k', 'readwrite'); t.onabort = full; t.objectStore('k').put(v, k); } catch { full(); } }, get = k => new Promise(r => { try { const q = db.transaction('k').objectStore('k').get(k); q.onsuccess = () => r(q.result); q.onerror = () => r(null); } catch { r(null); } });
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
let kT; const keepNow = () => { clearTimeout(kT); kT = 0; if (!S || isDemo || !sid) return; put('p:' + sid, { S: JSON.parse(JSON.stringify(S)), diff, now, ini, audioAsIs }); const e = lib.find(x => x.id === sid), t = S.title.trim() || 'Untitled', a = S.artist.trim(); if (e && (e.title !== t || e.artist !== a)) { e.title = t; e.artist = a; put('lib', lib); songsUi(); } };
function keep() { if (isDemo) return; clearTimeout(kT); kT = setTimeout(keepNow, 500); }
// put the finished song away, then give the next one its own place
function shelve() { if (S && !isDemo && sid) keepNow(); clearTimeout(kT); kT = 0; sid = null; }
function keepSong() { sid = newId(); lib.push({ id: sid, title: S.title.trim() || 'Untitled', artist: S.artist.trim() }); put('s:' + sid, { ...song, extras }); put('lib', lib); put('last', sid); keepNow(); songsUi(); try { navigator.storage.persist().catch(() => { }); } catch { } }
async function loadLib() {
  lib = await get('lib') || []; if (lib.length) return;
  const [p, g] = await Promise.all([get('project'), get('song')]); if (!p || !g || !g.blob) return; // from before the library: move it in
  const id = newId(), l = [{ id, title: (p.S.title || '').trim() || 'Untitled', artist: (p.S.artist || '').trim() }]; const ok = await new Promise(r => { try { const t = db.transaction('k', 'readwrite'), o = t.objectStore('k'); o.put(p, 'p:' + id); o.put(g, 's:' + id); o.put(l, 'lib'); o.put(id, 'last'); o.delete('project'); o.delete('song'); t.oncomplete = () => r(true); t.onabort = t.onerror = () => r(false); } catch { r(false); } }); if (ok) lib = l;
}
async function openSaved(id, first) {
  const n = ++job; stop(); busy(first ? 'Opening your last song' : 'Opening the song', 0);
  try { const [p, g] = await Promise.all([get('p:' + id), get('s:' + id)]); if (!p || !g || !g.blob) throw new Error('That song is missing from this browser.'); const b = await whamMix(await decode(g.blob), g.extras || [], p.ini); if (n !== job) return true; if (!first) shelve(); reset(); S = Object.assign(blank(), p.S); buf = b; song = { blob: g.blob, name: g.name }; extras = g.extras || []; ini = p.ini; audioAsIs = p.audioAsIs; isDemo = false; sid = id; diff = p.diff || 'Expert'; $('lvl').value = diff; waves = outline(b); put('last', id); refresh(); seek(p.now || 0); songsUi();
  } finally { if (n === job) busy(null); }
  const a = await listen(buf, false).catch(() => null); if (n === job && a) { an = a; ui(); draw(); } return true;
}
function songsUi() {
  const opt = (v, t) => { const o = document.createElement('option'); o.value = v; o.textContent = t; return o; }, seen = {}; $('songs').replaceChildren(...(sid ? [] : [opt('', isDemo ? 'Practice loop' : 'Not saved')]), ...lib.map(e => { const t = e.title + (e.artist ? ' – ' + e.artist : ''), n = seen[t] = (seen[t] || 0) + 1; return opt(e.id, n > 1 ? `${t} (${n})` : t); })); $('songs').value = sid || ''; $('songDel').disabled = !sid; $('songDel').textContent = 'Remove'; sure = 0;
}
let sure = 0; $('songs').onchange = () => { const id = $('songs').value; if (id && id !== sid) openSaved(id).catch(e => { say(e.message || 'That song could not be opened.'); songsUi(); }); };
$('zip').onclick = () => choose('.zip,.chart,.ini,audio/*,.ogg,.opus');
$('songDel').onclick = async () => {
  if (!sid) return; if (Date.now() - sure > 5000) { sure = Date.now(); $('songDel').textContent = 'Really remove?'; say(`Press again to remove “${S.title || 'Untitled'}” and all its charts from this browser. This can’t be undone.`, 5000); setTimeout(() => { if (sure && Date.now() - sure >= 5000) songsUi(); }, 5100); return; }
  const id = sid, t = S.title || 'Untitled'; stop(); clearTimeout(kT); kT = 0; sid = null; lib = lib.filter(e => e.id !== id); put('lib', lib); try { const o = db.transaction('k', 'readwrite').objectStore('k'); o.delete('p:' + id); o.delete('s:' + id); o.delete('g:' + id); } catch { }
  if (lib.length) await openSaved(lib[lib.length - 1].id, true).catch(() => { }); else { isDemo = true; const b = await demoSong(); await newSong(null, 'Practice loop', b, true); } say(`Removed “${t}”.`);
};
addEventListener('pagehide', () => { if (kT) keepNow(); }); document.addEventListener('visibilitychange', () => { if (document.hidden && kT) keepNow(); });

new ResizeObserver(size).observe($('stage')); document.fonts && document.fonts.ready.then(() => { if (S) { drawOverview(); draw(); } });
(async () => {
  size(); await idb; if (db) { const y = await get('styles'); if (y) { styles = y; if (S) ui(); } await loadLib(); if (job) return; const last = await get('last'), id = lib.some(e => e.id === last) ? last : lib.length ? lib[lib.length - 1].id : null; if (id) try { await openSaved(id, true); return; } catch { job = 0; } }
  if (job) return; busy('Getting ready', 0); const b = await demoSong(); if (!job) await newSong(null, 'Practice loop', b, true);
})().catch(e => { busy(null); say(e.message || 'Something went wrong while starting.'); });


// Workspace navigation is independent of chart and playback state.
for (const button of document.querySelectorAll('[data-pane]')) {
  button.onclick = () => {
    for (const item of document.querySelectorAll('[data-pane]')) {
      item.setAttribute('aria-pressed', item === button);
      $(item.dataset.pane).hidden = item !== button;
    }
    $('inspector').scrollTop = 0;
  };
}
for (const button of document.querySelectorAll('[data-show]')) {
  button.onclick = () => {
    $('app').dataset.view = button.dataset.show;
    for (const item of document.querySelectorAll('[data-show]')) {
      item.setAttribute('aria-pressed', item === button);
    }
  };
}

function paintRanges() {
  $('densityValue').value = $('density').value + '%';
  $('holdValue').value = ['Long only', 'Balanced', 'Frequent'][$('holds').value];
  for (const slider of document.querySelectorAll('input[type=range]')) {
    const percent = 100 * (slider.valueAsNumber - Number(slider.min)) / (Number(slider.max) - Number(slider.min));
    slider.style.setProperty('--level', percent + '%');
  }
}
document.addEventListener('input', e => {
  if (e.target.type === 'range') paintRanges();
});
paintRanges();

$('help').onclick = () => {
  stop();
  $('guide').showModal();
};
$('closeHelp').onclick = () => $('guide').close();
$('importSong').onclick = () => $('open').click();
$('rewind').onclick = () => { if (S) seek(0); };

function showPanels(focus, settings) {
  $('app').classList.toggle('focused', focus);
  $('app').classList.toggle('expanded', settings);
  $('focusMode').setAttribute('aria-pressed', focus);
  $('focusMode').textContent = focus ? 'Exit focus' : 'Focus';
  $('options').setAttribute('aria-expanded', settings);
}
$('focusMode').onclick = () => showPanels(!$('app').classList.contains('focused'), false);
$('options').onclick = () => showPanels(false, !$('app').classList.contains('expanded'));

const toolHelp = {
  draw: 'Press a lane to add a note. Drag up to hold it.',
  select: 'Drag a box to select notes. Drag a note to move it.',
  erase: 'Sweep over notes to erase them. Undo restores the last edit.',
  undo: 'Reverse your last chart edit.',
  redo: 'Restore the edit you just undid.',
  focusMode: 'Hide the side panels for more editing space.',
  options: 'Adjust automatic charting, timing, tap patterns and sharing.'
};
const toolHint = document.createElement('p');
$('tips').append(toolHint);
function previewHelp(button) {
  const text = button && toolHelp[button.dataset.tool || button.id];
  toolHint.textContent = text || '';
  $('selT').hidden = !!text;
}
for (const button of $('toolbar').querySelectorAll('button')) {
  button.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') previewHelp(button); });
  button.addEventListener('pointerleave', () => previewHelp());
  button.addEventListener('focus', () => previewHelp(button));
  button.addEventListener('blur', () => previewHelp());
  button.addEventListener('click', () => previewHelp());
}

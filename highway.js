// Highways: turn a picture or a short video into something Clone Hero can use, and say honestly whether notes will be easy to see on it.
// Clone Hero wants 512 x 1024: .png or .jpg for pictures, VP8 .webm for videos.
const HW_W = 512, HW_H = 1024;
let hwList = [], hw = null, hwBoard = { key: null, el: null, kind: null }; // hw: the one being made
const canvasOf = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }, hwClamp = (v, a, b) => Math.max(a, Math.min(b, v));

// ---------- a small WebM writer for VP8 frames ----------
function webm(frames, w, h, seconds) { // frames: [{ data: Uint8Array, ms, key }]
  const cat = a => { const n = a.reduce((s, x) => s + x.length, 0), o = new Uint8Array(n); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
  const uint = v => { const b = []; do { b.unshift(v % 256); v = Math.floor(v / 256); } while (v); return new Uint8Array(b); }, str = s => new TextEncoder().encode(s), f64 = v => { const b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, v); return b; };
  const id = x => uint(x), size = n => { const b = new Uint8Array(8); b[0] = 1; let v = n; for (let i = 7; i > 0; i--) { b[i] = v % 256; v = Math.floor(v / 256); } return b; }, el = (x, d) => { const c = Array.isArray(d) ? cat(d) : d; return cat([id(x), size(c.length), c]); };
  const head = el(0x1A45DFA3, [el(0x4286, uint(1)), el(0x42F7, uint(1)), el(0x42F2, uint(4)), el(0x42F3, uint(8)), el(0x4282, str('webm')), el(0x4287, uint(2)), el(0x4285, uint(2))]);
  const info = el(0x1549A966, [el(0x2AD7B1, uint(1000000)), el(0x4489, f64(seconds * 1000)), el(0x4D80, str('Fret')), el(0x5741, str('Fret'))]);
  const tracks = el(0x1654AE6B, el(0xAE, [el(0xD7, uint(1)), el(0x73C5, uint(1)), el(0x9C, uint(0)), el(0x83, uint(1)), el(0x86, str('V_VP8')), el(0x23E383, uint(Math.round(seconds * 1e9 / frames.length))), el(0xE0, [el(0xB0, uint(w)), el(0xBA, uint(h))])]));
  const groups = []; for (const f of frames) { if (f.key || !groups.length) groups.push([]); groups[groups.length - 1].push(f); }
  const clusters = groups.map(g => { const t0 = Math.round(g[0].ms); return { t0, b: el(0x1F43B675, [el(0xE7, uint(t0)), ...g.map(f => { const d = Math.round(f.ms) - t0; return el(0xA3, [new Uint8Array([0x81, d >> 8 & 255, d & 255, f.key ? 0x80 : 0]), f.data]); })]) }; });
  const cuesOf = at => el(0x1C53BB6B, clusters.map((c, i) => el(0xBB, [el(0xB3, uint(c.t0)), el(0xB7, [el(0xF7, uint(1)), el(0xF1, (() => { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt(at[i])); return b; })())])]))), len = cuesOf(clusters.map(() => 0)).length;
  let p = info.length + tracks.length + len; const at = clusters.map(c => { const q = p; p += c.b.length; return q; });
  return new Blob([head, id(0x18538067), size(p), info, tracks, cuesOf(at), ...clusters.map(c => c.b)], { type: 'video/webm' });
}

// ---------- framing ----------
// The part of the picture that is used. Loop smoothing borrows a strip below it, which is faded into the top.
const HW_EXTRA = 176, hwNeed = () => HW_H + (hw.kind === 'image' && hw.loop ? HW_EXTRA : 0);
function hwCrop() { const a = HW_W / hwNeed(), k = Math.min(hw.w / a, hw.h) / hw.zoom, h = k, w = k * a; return { w, h, x: (hw.w - w) * hw.px, y: (hw.h - h) * hw.py }; }
function hwPaint(c, el, dim = hw.dim) { // draws one finished 512 x 1024 frame
  const g = c.getContext('2d'), r = hwCrop(), H = hwNeed(), t = hw.tmp || (hw.tmp = canvasOf(HW_W, HW_H + HW_EXTRA)), q = t.getContext('2d'); g.globalAlpha = 1; q.imageSmoothingQuality = g.imageSmoothingQuality = 'high'; q.fillStyle = '#000'; q.fillRect(0, 0, HW_W, H);
  if (hw.soft) { const s = hw.small || (hw.small = canvasOf(40, 94)), z = s.getContext('2d'), h = Math.round(80 * H / HW_H); z.drawImage(el, r.x, r.y, r.w, r.h, 0, 0, 40, h); q.drawImage(s, 0, 0, 40, h, 0, 0, HW_W, H); } else q.drawImage(el, r.x, r.y, r.w, r.h, 0, 0, HW_W, H);
  g.drawImage(t, 0, 0, HW_W, HW_H, 0, 0, HW_W, HW_H); if (H > HW_H) for (let y = 0; y < HW_EXTRA; y += 2) { g.globalAlpha = 1 - y / HW_EXTRA; g.drawImage(t, 0, HW_H + y, HW_W, 2, 0, y, HW_W, 2); }
  g.globalAlpha = 1; if (dim > 0) { g.fillStyle = `rgba(0,0,0,${dim})`; g.fillRect(0, 0, HW_W, HW_H); }
}

// ---------- is it any good to play on? ----------
function hwLook(el) { // measured before darkening; darkening scales all of it
  const c = canvasOf(HW_W, HW_H), s = canvasOf(64, 128), z = s.getContext('2d', { willReadFrequently: true }); hwPaint(c, el, 0); z.imageSmoothingQuality = 'high'; z.drawImage(c, 0, 0, 64, 128); const d = z.getImageData(0, 0, 64, 128).data, l = new Float32Array(64 * 128); let sum = 0, loud = 0;
  for (let i = 0; i < l.length; i++) { const r = d[i * 4] / 255, g = d[i * 4 + 1] / 255, b = d[i * 4 + 2] / 255; l[i] = .3 * r + .59 * g + .11 * b; sum += l[i]; const m = Math.max(r, g, b); if (m > .6 && m - Math.min(r, g, b) > .4) loud++; }
  let e = 0, seam = 0; for (let y = 0; y < 127; y++) for (let x = 0; x < 63; x++) e += Math.abs(l[y * 64 + x] - l[y * 64 + x + 1]) + Math.abs(l[y * 64 + x] - l[y * 64 + 64 + x]); for (let x = 0; x < 64; x++) seam += Math.abs(l[x] - l[127 * 64 + x]);
  return { mean: sum / l.length, high: [...l].sort((a, b) => a - b)[Math.floor(l.length * .95)], busy: e / (127 * 63 * 2), loud: loud / l.length, seam: seam / 64 };
}
// A video is judged by its worst moments: four frames across the loop.
async function hwSample() { const h = hw; if (!h || h.kind !== 'video') return; const l = []; h.busy = true; h.el.pause(); for (const p of [.02, .35, .65, .95]) { await hwSeek(Math.min(h.dur - .05, h.start + h.len * p)); if (hw !== h) return; const c = canvasOf(h.w, h.h); c.getContext('2d').drawImage(h.el, 0, 0, h.w, h.h); l.push(c); } h.samples = l; h.busy = false; h.el.play().catch(() => { }); }
function hwMeasure() { const l = (hw.samples || [hw.el]).map(hwLook), o = { ...l[0] }; for (const x of l) for (const k in o) o[k] = Math.max(o[k], x[k]); hw.look = o; if (hw.auto) hw.dim = Math.round(hwClamp(1 - hwKeep(o), 0, .8) * 20) / 20; hw.done = false; }
const hwAgain = async () => { const h = hw; if (!h || h.busy) return; await hwSample(); if (hw === h) { hwMeasure(); hwForm(); } };
const hwKeep = k => Math.min(1, .3 / Math.max(.01, k.mean), .62 / Math.max(.01, k.high), .034 / Math.max(.001, k.busy), k.loud > .15 ? .6 : 1); // how much of the brightness notes can live with
function hwJudge() {
  const k = hw.look, keep = 1 - hw.dim, best = hwKeep(k), over = keep / best, list = [], r = hwCrop(), sharp = r.w / HW_W;
  list.push(over > 1.5 ? ['bad', 'Notes will be hard to see. Darken it more.'] : over > 1.12 ? ['warn', 'Notes are readable, but a little darker would help.'] : ['ok', hw.dim > .04 ? `Notes are easy to see, darkened ${Math.round(hw.dim * 100)}%.` : 'Notes are easy to see on it.']);
  if (k.busy * keep > .05 && !hw.soft) list.push(['warn', 'It has a lot of small detail. Soften it if notes get lost.']);
  list.push(sharp < .35 ? ['bad', `Too small: it will look blurry. Clone Hero uses ${HW_W} × ${HW_H}.`] : sharp < .75 ? ['warn', 'A bit small, so it will look slightly soft.'] : ['ok', 'Sharp enough.']);
  const cut = 1 - r.w * r.h / (hw.w * hw.h); list.push(cut > .3 ? ['ok', 'Only the box below is used, since a highway is tall and narrow. Drag it to choose.'] : ['ok', 'The shape fits.']);
  if (hw.kind === 'image') list.push(hw.loop ? ['ok', 'Loops smoothly as it scrolls.'] : k.seam > .07 ? ['warn', 'You will see a line where it repeats. Turn on smooth loop.'] : ['ok', 'Repeats without a clear line.']);
  else { list.push(hw.can === false ? ['bad', 'This browser can’t make Clone Hero’s video format. Use Chrome, Edge or Firefox on a computer, or save one frame as a picture.'] : ['ok', `${hw.len} second loop, made in the format Clone Hero needs.`]); }
  const bad = list.some(x => x[0] === 'bad'), warn = list.some(x => x[0] === 'warn'); return { list, state: bad ? 'bad' : warn ? 'warn' : 'ok', title: bad ? 'Not ready yet' : warn ? 'This will work' : 'This looks great' };
}

// ---------- the maker ----------
const hwErr = m => { $('hwT').textContent = m; say(m, 7000); };
async function hwOpenFile(f) {
  if (!f) return; hwClose(); const url = URL.createObjectURL(f), video = /^video\//.test(f.type) || /\.(mp4|webm|mov|m4v|mkv)$/i.test(f.name), name = f.name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim().slice(0, 40) || 'My highway';
  try {
    let el, w, h, dur = 0;
    if (video) { el = document.createElement('video'); el.muted = true; el.playsInline = true; el.preload = 'auto'; el.src = url; await new Promise((ok, no) => { el.onloadeddata = ok; el.onerror = no; setTimeout(no, 20000); }); w = el.videoWidth; h = el.videoHeight; dur = el.duration; if (!w || !isFinite(dur) || dur < .5) throw 0; }
    else { el = new Image(); el.src = url; await el.decode(); w = el.naturalWidth; h = el.naturalHeight; if (!w || !h) throw 0; if (w * h > 24e6) { const s = Math.sqrt(12e6 / (w * h)), c = canvasOf(Math.round(w * s), Math.round(h * s)); c.getContext('2d').drawImage(el, 0, 0, c.width, c.height); el = c; w = c.width; h = c.height; } }
    hw = { kind: video ? 'video' : 'image', el, url, w, h, dur, zoom: 1, px: .5, py: .5, dim: 0, soft: false, loop: !video, start: 0, len: Math.min(10, [20, 15, 10, 8, 5, 3, 2, 1].find(n => n <= Math.min(10, dur)) || 1), out: canvasOf(HW_W, HW_H) };
    if (video) { hw.start = Math.min(dur * .25, Math.max(0, dur - hw.len - .6)); await hwSeek(hw.start); hw.can = await hwCan(); el.play().catch(() => { }); }
    hw.auto = true; const mine = hw; await hwSample(); if (hw !== mine) return; hwMeasure(); $('hwName').value = name; $('hwMake').hidden = false; $('hwT').textContent = ''; hwForm(); hwTick(); $('hwMake').scrollIntoView({ block: 'nearest' });
  } catch (e) { URL.revokeObjectURL(url); hw = null; hwErr(/hei[cf]/i.test(f.name + f.type) ? 'This browser can’t open iPhone HEIC photos. Open Fret on the iPhone, or save the photo as a JPG first.' : `That ${video ? 'video' : 'picture'} could not be opened here. Try ${video ? 'an MP4 or WebM' : 'a JPG or PNG'}.`); }
}
function hwClose() { if (!hw) return; cancelAnimationFrame(hw.raf); if (hw.kind === 'video') { hw.el.pause(); hw.el.removeAttribute('src'); hw.el.load(); } URL.revokeObjectURL(hw.url); hw = null; $('hwMake').hidden = true; }
const hwSeek = t => new Promise(r => { const v = hw.el, d = () => { v.removeEventListener('seeked', d); clearTimeout(k); r(); }, k = setTimeout(d, 3000); if (Math.abs(v.currentTime - t) < 1e-4 && v.readyState > 1) { clearTimeout(k); return r(); } v.addEventListener('seeked', d); v.currentTime = t; });
const hwConfig = { codec: 'vp8', width: HW_W, height: HW_H, bitrate: 5e6, framerate: 30 };
async function hwCan() { try { return !!(window.VideoEncoder && window.VideoFrame && (await VideoEncoder.isConfigSupported(hwConfig)).supported); } catch { return false; } }
function hwForm() {
  if (!hw) return; const j = hwJudge(), v = hw.kind === 'video'; $('hwVerdict').textContent = j.title; $('hwVerdict').className = j.state; $('hwChecks').replaceChildren(...j.list.map(([s, t]) => { const li = document.createElement('li'); li.className = s; li.textContent = t; return li; }));
  $('hwZoom').value = hw.zoom; $('hwDim').value = hw.dim; $('hwSoft').checked = hw.soft; $('hwLoop').checked = hw.loop; $('hwLoopL').textContent = v ? 'Blend the end into the start' : 'Smooth loop'; $('hwVideo').hidden = !v; $('hwFrame').hidden = !v; $('hwSave').disabled = v && !hw.can;
  if (v) { $('hwStart').max = Math.max(0, hw.dur - hw.len); $('hwStart').value = hw.start; $('hwLen').value = String(hw.len); for (const o of $('hwLen').options) o.disabled = +o.value > hw.dur; $('hwStartT').textContent = `${Math.floor(hw.start / 60)}:${String(Math.floor(hw.start % 60)).padStart(2, '0')}`; }
  paintRanges();
}
function hwTick(ms = 0) {
  if (!hw) return; hw.raf = requestAnimationFrame(hwTick); const cv3 = $('hwView'); if (!cv3.offsetWidth || hw.busy) return;
  if (hw.kind === 'video' && (hw.el.currentTime > hw.start + hw.len || hw.el.currentTime < hw.start - .2) && !hw.el.seeking) { hw.el.currentTime = hw.start; hw.el.play().catch(() => { }); }
  if (hw.kind === 'video' || !hw.done) { hwPaint(hw.out, hw.el); hw.done = true; hwBox(); } hw3d(cv3, hw.out, ms / 1000, hw.kind === 'video');
}
function hwBox() { // the whole picture, with the part that is used lit up
  const c = $('hwCrop'), W = c.clientWidth || 260, k = Math.min(W / hw.w, 170 / hw.h), w = Math.round(hw.w * k), h = Math.round(hw.h * k), D = Math.min(2, devicePixelRatio || 1); if (c.width !== W * D || c.height !== h * D) { c.width = W * D; c.height = h * D; c.style.height = h + 'px'; } const g = c.getContext('2d'), r = hwCrop(), ox = (W - w) / 2; hw.box = { k, ox };
  g.setTransform(D, 0, 0, D, 0, 0); g.clearRect(0, 0, W, h); g.drawImage(hw.el, ox, 0, w, h); g.fillStyle = 'rgba(8,10,16,.68)'; g.fillRect(ox, 0, w, h); g.drawImage(hw.el, r.x, r.y, r.w, r.h, ox + r.x * k, r.y * k, r.w * k, r.h * k); g.strokeStyle = '#71efcf'; g.lineWidth = 2; g.strokeRect(ox + r.x * k + 1, r.y * k + 1, r.w * k - 2, r.h * k - 2);
}
const HW_GEMS = [[0, 0], [1, .5], [2, 1], [3, 1.5], [4, 2], [2, 2.5], [0, 3], [1, 3], [3, 3.5], [2, 4.5], [4, 5], [1, 5.5]], HW_COL = ['#2fcf6b', '#ff4f64', '#ffd23c', '#4a9bff', '#ff9440'];
function hw3d(c, tile, t, still) { // roughly how it looks in the game
  const D = Math.min(2, devicePixelRatio || 1), W = c.clientWidth, H = Math.round(W * .82); if (c.width !== W * D || c.height !== H * D) { c.width = W * D; c.height = H * D; c.style.height = H + 'px'; } const g = c.getContext('2d'); g.setTransform(D, 0, 0, D, 0, 0); g.fillStyle = '#07090e'; g.fillRect(0, 0, W, H);
  const top = H * .1, bot = H, wide = W * .94, far = 4.2, near = 1, X = W / 2, row = z => top + (bot - top) * ((near / z - near / far) / (1 - near / far)), width = z => wide * near / z, move = t * .9, span = 2.1; // z: 1 at the player, `far` at the horizon; one picture covers `span`
  for (let y = Math.floor(top); y < bot; y++) { const u = (y + .5 - top) / (bot - top), z = near / (u * (1 - near / far) + near / far), v = 1 - (((z - near) / span + (still ? 0 : move / span)) % 1 + 1) % 1, w = width(z); g.drawImage(tile, 0, Math.min(HW_H - 1, v * HW_H), HW_W, 1, X - w / 2, y, w, 1.6); }
  g.lineWidth = 1; g.strokeStyle = 'rgba(255,255,255,.3)'; for (let i = 0; i <= 5; i++) { const s = i / 5 - .5; g.beginPath(); g.moveTo(X + s * width(far), top); g.lineTo(X + s * wide, bot); g.stroke(); }
  const strike = 1.18; HW_COL.forEach((k, i) => { const w = width(strike) / 5, x = X + (i - 2) * w; g.strokeStyle = k; g.lineWidth = 3; g.beginPath(); g.ellipse(x, row(strike), w * .36, w * .15, 0, 0, 7); g.stroke(); });
  const loop = 6; HW_GEMS.map(([l, b]) => [l, strike + (((b * .62 - move) % (loop * .62)) + loop * .62) % (loop * .62)]).filter(n => n[1] < far).sort((a, b) => b[1] - a[1]).forEach(([l, z]) => { const w = width(z) / 5, x = X + (l - 2) * w, y = row(z); g.fillStyle = 'rgba(0,0,0,.45)'; g.beginPath(); g.ellipse(x, y + w * .07, w * .42, w * .18, 0, 0, 7); g.fill(); g.fillStyle = HW_COL[l]; g.beginPath(); g.ellipse(x, y, w * .4, w * .17, 0, 0, 7); g.fill(); g.fillStyle = '#fff'; g.beginPath(); g.ellipse(x, y - w * .03, w * .17, w * .07, 0, 0, 7); g.fill(); });
  const f = g.createLinearGradient(0, top, 0, top + H * .3); f.addColorStop(0, '#07090e'); f.addColorStop(1, 'rgba(7,9,14,0)'); g.fillStyle = f; g.fillRect(0, top - 1, W, H * .3);
}
const blobOf = (c, type, q) => new Promise((ok, no) => c.toBlob(b => b ? ok(b) : no(new Error('The picture could not be saved.')), type, q));
async function hwMovie(progress) { // plays through the clip frame by frame and writes it as VP8
  const FPS = 30, N = Math.round(hw.len * FPS), B = hw.loop ? Math.min(15, Math.floor((hw.dur - hw.start - hw.len) * FPS)) : 0, frames = [], c = hw.out, g = c.getContext('2d'), mix = []; let err = null; hw.el.pause();
  const enc = new VideoEncoder({ output: k => { const d = new Uint8Array(k.byteLength); k.copyTo(d); frames.push({ data: d, ms: k.timestamp / 1000, key: k.type === 'key' }); }, error: e => err = e }); enc.configure(hwConfig);
  for (let i = 0; i < B; i++) { await hwSeek(hw.start + (N + i) / FPS); hwPaint(c, hw.el); const m = canvasOf(HW_W, HW_H); m.getContext('2d').drawImage(c, 0, 0); mix.push(m); }
  for (let i = 0; i < N; i++) { if (err) throw err; if (!hw) throw new Error('Stopped.'); await hwSeek(Math.min(hw.dur - .02, hw.start + (i + .01) / FPS)); hwPaint(c, hw.el); if (i < B) { g.globalAlpha = 1 - (i + 1) / (B + 1); g.drawImage(mix[i], 0, 0); g.globalAlpha = 1; } const f = new VideoFrame(c, { timestamp: Math.round(i * 1e6 / FPS), duration: Math.round(1e6 / FPS) }); enc.encode(f, { keyFrame: i % 30 === 0 }); f.close(); while (enc.encodeQueueSize > 8) await new Promise(r => setTimeout(r, 5)); progress((i + 1) / N); }
  await enc.flush(); enc.close(); if (err) throw err; return webm(frames, HW_W, HW_H, N / FPS);
}
async function hwSave(asPicture) {
  if (!hw || hw.busy) return; const name = $('hwName').value.replace(/[\\/:*?"<>|\x00-\x1f]/g, '').replace(/\.+$/, '').trim().slice(0, 40) || 'My highway', kind = asPicture ? 'image' : hw.kind; hw.busy = true;
  try {
    busy('Making the highway', 0); hwPaint(hw.out, hw.el); const t = canvasOf(64, 128); t.getContext('2d').drawImage(hw.out, 0, 0, 64, 128); const blob = kind === 'video' ? await hwMovie(p => busy('Making the highway', p)) : await blobOf(hw.out, 'image/jpeg', .93); busy(null);
    let n = name, i = 2; while (hwList.some(x => x.name === n)) n = `${name} ${i++}`; const id = newId(); put('h:' + id, { blob, kind }); hwList.push({ id, name: n, kind, size: blob.size, thumb: t.toDataURL('image/jpeg', .8) }); put('hw', hwList); hwClose(); change(() => S.hw = id); hwUi(); $('hwList').scrollIntoView({ block: 'nearest' }); say(`Saved \u201c${n}\u201d and put it on this song.`, 4000);
  } catch (e) { busy(null); if (hw) hw.busy = false; hwErr(`That didn’t work: ${e.message || 'the video could not be read'}. Try a shorter clip.`); }
}

// ---------- the ones that are saved ----------
const hwName = x => x.kind === 'video' ? 'webm' : 'jpg';
async function hwDownload(x) {
  const h = await get('h:' + x.id); if (!h) return say('That highway is missing from this browser.'); const file = x.kind === 'video' ? makeZip([{ name: `${x.name}/highway.webm`, data: new Uint8Array(await h.blob.arrayBuffer()) }]) : h.blob, fn = x.name + (x.kind === 'video' ? '.zip' : '.jpg');
  try { if (dl) await dl.save({ filename: fn, data: file }); else { const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = fn; a.click(); } say(x.kind === 'video' ? 'Unzip it into Clone Hero > Custom > Video Highways, then restart the game.' : 'Put it in Clone Hero > Custom > Highways, then restart the game.', 9000); } catch (e) { if (!e || e.code !== 'declined') say('This device can’t save the file here.'); }
}
function hwUi() {
  if (!S) return; const mk = (t, f, on) => { const b = document.createElement('button'); b.textContent = t; b.onclick = f; if (on) b.className = 'main'; return b; };
  $('hwList').replaceChildren(...[...hwList].reverse().map(x => { const d = document.createElement('div'), i = new Image(), w = document.createElement('div'), n = document.createElement('strong'), k = document.createElement('span'), r = document.createElement('div'), on = S.hw === x.id; d.className = 'hwCard' + (on ? ' on' : ''); i.src = x.thumb; i.alt = ''; n.textContent = x.name; k.textContent = `${x.kind === 'video' ? 'Video' : 'Picture'}, ${x.size > 1e6 ? (x.size / 1e6).toFixed(1) + ' MB' : Math.round(x.size / 1e3) + ' KB'}`; r.className = 'hwRow';
    r.append(mk(on ? 'On this song' : 'Use on this song', () => { change(() => { if (on) delete S.hw; else S.hw = x.id; }); hwUi(); }, on), mk('Download', () => hwDownload(x)), mk('Delete', () => { if (S.hw === x.id) change(() => delete S.hw); hwList = hwList.filter(y => y !== x); put('hw', hwList); try { db.transaction('k', 'readwrite').objectStore('k').delete('h:' + x.id); } catch { } hwUi(); say(`Deleted \u201c${x.name}\u201d.`); })); w.append(n, k, r); d.append(i, w); return d; }));
  $('hwEmpty').hidden = hwList.length > 0; $('hwHow').hidden = !hwList.length; hwLoad();
}
// The highway this song uses: one made here, or one that came inside its zip.
const hwOwn = () => extras.find(f => /^highway\.(png|jpe?g|webm)$/i.test(f.name));
async function hwLoad() {
  const x = hwList.find(x => x.id === (S && S.hw)), own = !x && hwOwn(), key = x ? x.id : own ? own.name + own.size : null; if (hwBoard.key === key) return; if (hwBoard.kind === 'video' && hwBoard.el) hwBoard.el.pause(); const b = hwBoard = { key, el: null, kind: null }; if (!key) return draw();
  try { const h = x ? await get('h:' + x.id) : { blob: own, kind: /webm$/i.test(own.name) ? 'video' : 'image' }, url = URL.createObjectURL(h.blob); let el; if (h.kind === 'video') { el = document.createElement('video'); el.muted = el.loop = el.playsInline = true; el.src = url; await new Promise((ok, no) => { el.onloadeddata = ok; el.onerror = no; }); el.ontimeupdate = null; } else { const im = new Image(); im.src = url; await im.decode(); el = canvasOf(HW_W, HW_H); el.getContext('2d').drawImage(im, 0, 0, HW_W, HW_H); URL.revokeObjectURL(url); } if (hwBoard !== b) return; b.el = el; b.kind = h.kind; draw(); } catch { if (hwBoard === b) b.el = null; }
}
function drawHighway(c, x, w) { // on Fret's own board, moving with the notes
  const { key, el, kind } = hwBoard, want = S && (S.hw && hwList.some(h => h.id === S.hw) ? S.hw : null), own = !want && hwOwn(); if (key !== (want || (own ? own.name + own.size : null))) hwLoad(); if (!el) return; const h = w * 2; c.save(); c.beginPath(); c.rect(x, 0, w, H); c.clip();
  if (kind === 'video') { if (src && el.paused) el.play().catch(() => { }); else if (!src && !el.paused) el.pause(); for (let y = H - h; y > -h; y -= h) c.drawImage(el, x, y, w, h); } else for (let y = (now * zoom) % h - h; y < H; y += h) c.drawImage(el, x, y, w, h);
  c.restore();
}
async function highwayFile() { const x = hwList.find(x => x.id === S.hw); if (!x) return null; const h = await get('h:' + x.id); return h ? { name: 'highway.' + hwName(x), data: new Uint8Array(await h.blob.arrayBuffer()) } : null; }

let hwSeen; const hwSync = () => { const k = (S.hw || '') + '|' + sid; if (k !== hwSeen) { hwSeen = k; hwUi(); } };
$('hwOpen').onclick = () => { $('hwFile').value = ''; $('hwFile').click(); }; $('hwFile').onchange = e => hwOpenFile(e.target.files[0]); $('hwCancel').onclick = hwClose; $('hwSave').onclick = () => hwSave(false); $('hwFrame').onclick = () => hwSave(true);
const hwSet = (k, v, look) => { if (!hw || hw.busy) return; hw[k] = v; hw.done = false; if (k === 'dim') hw.auto = false; if (look) hwMeasure(); hwForm(); };
$('hwZoom').oninput = e => hwSet('zoom', +e.target.value, true); $('hwDim').oninput = e => hwSet('dim', +e.target.value); $('hwSoft').onchange = e => hwSet('soft', e.target.checked, true); $('hwLoop').onchange = e => hwSet('loop', e.target.checked, true);
$('hwStart').oninput = e => { hwSet('start', +e.target.value); if (hw) hw.el.currentTime = hw.start; }; $('hwLen').onchange = e => { hwSet('len', +e.target.value); if (hw) hwSet('start', Math.min(hw.start, Math.max(0, hw.dur - hw.len))); hwAgain(); }; $('hwStart').onchange = () => hwAgain();
{
  const c = $('hwCrop'); let d = null; const mv = (dx, dy) => { const r = hwCrop(), a = hw.w - r.w, b = hw.h - r.h; hw.px = a > 1 ? hwClamp(hw.px + dx / a, 0, 1) : .5; hw.py = b > 1 ? hwClamp(hw.py + dy / b, 0, 1) : .5; hw.done = false; };
  c.addEventListener('pointerdown', e => { if (!hw) return; e.preventDefault(); c.focus({ preventScroll: true }); try { c.setPointerCapture(e.pointerId); } catch { } d = { x: e.clientX, y: e.clientY }; }); c.addEventListener('pointermove', e => { if (!d || !hw) return; mv((e.clientX - d.x) / hw.box.k, (e.clientY - d.y) / hw.box.k); d = { x: e.clientX, y: e.clientY }; });
  const up = () => { if (d && hw) { hwMeasure(); hwForm(); } d = null; }; c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
  c.addEventListener('keydown', e => { const k = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]; if (!k || !hw) return; e.preventDefault(); e.stopPropagation(); mv(k[0] * hw.w * .02, k[1] * hw.h * .02); hwMeasure(); hwForm(); });
}
idb.then(async () => { if (db) { const l = await get('hw'); if (Array.isArray(l)) hwList = l; } hwUi(); });

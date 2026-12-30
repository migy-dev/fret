// Whammy: bends the pitch of held notes, in Fret and in the exported song.
// Clone Hero only bends a song's separate guitar track, so the export puts what should bend, during held notes, on that track.
// This one file runs in three places: the page, a worker that pulls the singing and melody out of the drums and bass, and the sound engine.
if (typeof AudioWorkletProcessor !== 'undefined') {
  // Pitch bend: reads the sound a little slower than it arrives, and jumps forward at a matching spot when it falls behind.
  registerProcessor('fret-bend', class extends AudioWorkletProcessor {
    static get parameterDescriptors() { return [{ name: 'bend', defaultValue: 0, minValue: 0, maxValue: 12, automationRate: 'k-rate' }]; }
    constructor() { super(); this.N = 32768; this.b = [new Float32Array(this.N), new Float32Array(this.N)]; this.m = new Float32Array(this.N); this.p = 0; this.lo = Math.round(sampleRate * .004); this.hi = Math.round(sampleRate * .055); this.F = Math.round(sampleRate * .014); this.d = this.lo; this.e = 0; this.f = 0; this.s = 0; }
    match() { // the delay near the front that sounds most like where we are now
      const { m, p, N } = this, K = N - 1, n = Math.round(sampleRate * .012), at = p - Math.round(this.d); let best = -2, out = this.lo;
      for (let d = this.lo; d < this.hi * .6; d += 3) { let xy = 0, xx = 1e-6, yy = 1e-6; for (let i = 0; i < n; i += 4) { const x = m[at - i & K], y = m[p - d - i & K]; xy += x * y; xx += x * x; yy += y * y; } const c = xy / Math.sqrt(xx * yy); if (c > best) { best = c; out = d; } }
      return out;
    }
    process(ins, outs, pr) {
      const i = ins[0], o = outs[0], K = this.N - 1, want = pr.bend[0]; if (!o.length) return true; const [A, B] = this.b, L = i[0], R = i[1] || i[0], n = o[0].length;
      const read = (b, d) => { const x = this.p - d, k = Math.floor(x), f = x - k; return b[k & K] * (1 - f) + b[k + 1 & K] * f; };
      for (let j = 0; j < n; j++) {
        this.p++; const q = this.p & K; A[q] = L ? L[j] : 0; B[q] = R ? R[j] : 0; this.m[q] = A[q] + B[q];
        this.s += (want - this.s) * .0012; const step = this.s < .01 ? 0 : 1 - 2 ** (-this.s / 12); this.d += step;
        if (this.f > 0) { this.e += step; const g = this.f / this.F; o[0][j] = read(A, this.d) * g + read(A, this.e) * (1 - g); if (o[1]) o[1][j] = read(B, this.d) * g + read(B, this.e) * (1 - g); if (!--this.f) this.d = this.e; }
        else { o[0][j] = read(A, this.d); if (o[1]) o[1][j] = read(B, this.d); if (this.d > this.hi) { this.e = this.match(); this.f = this.F; } }
      }
      return true;
    }
  });
} else if (typeof importScripts === 'function') {
  // Held pitches draw level lines in a spectrogram and drums draw upright ones, so comparing the two directions tells them apart.
  const N = 4096, HOP = 1024, B = N / 2 + 1, win = Float32Array.from({ length: N }, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / N)), cos = new Float32Array(N / 2), sin = new Float32Array(N / 2), rev = new Uint16Array(N);
  for (let i = 0; i < N / 2; i++) { cos[i] = Math.cos(2 * Math.PI * i / N); sin[i] = Math.sin(2 * Math.PI * i / N); } for (let i = 0; i < N; i++) { let r = 0; for (let b = 0, x = i; b < 12; b++, x >>= 1) r = r << 1 | x & 1; rev[i] = r; }
  const fft = (a, b) => { for (let i = 0; i < N; i++) { const j = rev[i]; if (j > i) { let t = a[i]; a[i] = a[j]; a[j] = t; t = b[i]; b[i] = b[j]; b[j] = t; } } for (let s = 2; s <= N; s <<= 1) { const h = s >> 1, k = N / s; for (let i = 0; i < N; i += s) for (let j = 0, w = 0; j < h; j++, w += k) { const u = i + j, v = u + h, x = a[v] * cos[w] + b[v] * sin[w], y = b[v] * cos[w] - a[v] * sin[w]; a[v] = a[u] - x; b[v] = b[u] - y; a[u] += x; b[u] += y; } } };
  const tmp = new Float32Array(17), mid = n => { for (let i = 1; i < n; i++) { const v = tmp[i]; let j = i - 1; while (j >= 0 && tmp[j] > v) { tmp[j + 1] = tmp[j]; j--; } tmp[j + 1] = v; } return tmp[n >> 1]; };
  const lead = (L, R, sr) => { // same length out as in; the first and last N samples are only there for context
    const n = L.length, T = Math.max(1, Math.ceil((n + N) / HOP)), re = [], im = [], mag = []; const at = t => t * HOP - N / 2;
    for (let t = 0; t < T; t++) { const a = new Float32Array(N), b = new Float32Array(N), o = at(t); for (let i = 0; i < N; i++) { const k = o + i; if (k >= 0 && k < n) { a[i] = L[k] * win[i]; b[i] = R[k] * win[i]; } } fft(a, b); re.push(a); im.push(b); const m = new Float32Array(B); for (let k = 0; k < B; k++) { const z = N - k & N - 1; m[k] = Math.sqrt((a[k] * a[k] + b[k] * b[k] + a[z] * a[z] + b[z] * b[z]) / 2); } mag.push(m); }
    const outL = new Float32Array(n), outR = new Float32Array(n), hz = sr / N, low = Float32Array.from({ length: B }, (_, k) => Math.min(1, Math.max(0, (k * hz - 130) / 110)));
    for (let t = 0; t < T; t++) {
      const a = re[t], b = im[t], g = mag[t], c = new Float32Array(B);
      for (let k = 0; k < B; k++) { if (!low[k]) continue; if (g[k] < 1e-5) { c[k] = low[k]; continue; } let q = 0; for (let j = -5; j <= 5; j++) tmp[q++] = mag[Math.min(T - 1, Math.max(0, t + j))][k]; const h = mid(q); q = 0; for (let j = -16; j <= 16; j += 2) tmp[q++] = g[Math.min(B - 1, Math.max(0, k + j))]; const p = mid(q) * 1.1; c[k] = low[k] * h * h / (h * h + p * p + 1e-12); }
      for (let k = 0; k < B; k++) { const m = c[k]; a[k] *= m; b[k] *= m; if (k && k < N / 2) { a[N - k] *= m; b[N - k] *= m; } }
      fft(b, a); const o = at(t), s = 1 / N / 1.5; for (let i = 0; i < N; i++) { const k = o + i; if (k >= 0 && k < n) { outL[k] += a[i] * win[i] * s; outR[k] += b[i] * win[i] * s; } }
    }
    return [outL, outR];
  };
  // ---- a guitar that plays along ----
  const hz = (m, tune) => 440 * 2 ** ((m - 69 + tune) / 12);
  // x: mono sound. Returns magnitude spectra, 8192 points, with the drums' upright lines worn down.
  const G = 8192, gw = Float32Array.from({ length: G }, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / G));
  const big = (() => { const c = new Float32Array(G / 2), s = new Float32Array(G / 2), r = new Uint16Array(G); for (let i = 0; i < G / 2; i++) { c[i] = Math.cos(2 * Math.PI * i / G); s[i] = Math.sin(2 * Math.PI * i / G); } for (let i = 0; i < G; i++) { let q = 0; for (let b = 0, x = i; b < 13; b++, x >>= 1) q = q << 1 | x & 1; r[i] = q; } return (a, b) => { for (let i = 0; i < G; i++) { const j = r[i]; if (j > i) { const t = a[i]; a[i] = a[j]; a[j] = t; } } for (let z = 2; z <= G; z <<= 1) { const h = z >> 1, k = G / z; for (let i = 0; i < G; i += z) for (let j = 0, w = 0; j < h; j++, w += k) { const u = i + j, v = u + h, x = a[v] * c[w] + b[v] * s[w], y = b[v] * c[w] - a[v] * s[w]; a[v] = a[u] - x; b[v] = b[u] - y; a[u] += x; b[u] += y; } } }; })();
  const looks = (x, hop) => { const o = []; for (let p = 0; p < Math.max(1, x.length - G / 2); p += hop) { const a = new Float32Array(G), b = new Float32Array(G), m = new Float32Array(G / 2); for (let i = 0; i < G; i++) a[i] = (x[p + i - G / 4] || 0) * gw[i]; big(a, b); for (let k = 0; k < G / 2; k++) m[k] = Math.sqrt(a[k] * a[k] + b[k] * b[k]); o.push(m); } return o; };
  // How far the whole song sits from standard tuning, in semitones: its clearest pitches vote.
  const tuning = (x, sr) => { let re = 0, im = 0; for (const m of looks(x, G)) for (let k = Math.ceil(200 * G / sr), z = 1600 * G / sr; k < z; k++) if (m[k] > m[k - 1] && m[k] > m[k + 1] && m[k] > 3 * (m[k - 3] + m[k + 3])) { const a = Math.log(m[k - 1]), b = Math.log(m[k]), c = Math.log(m[k + 1]), f = (k + .5 * (a - c) / (a - 2 * b + c)) * sr / G, n = 69 + 12 * Math.log2(f / 440), w = Math.sqrt(m[k]); re += w * Math.cos(2 * Math.PI * n); im += w * Math.sin(2 * Math.PI * n); } return re || im ? Math.atan2(im, re) / 2 / Math.PI : 0; };
  // The tune under one held note: which pitch rings the most, changing only when the music clearly does.
  const LOW = 55, HIGH = 78, tune4 = (x, sr, tune) => {
    const HOPG = 2048, F = looks(x, HOPG), P = HIGH - LOW + 1, at = (m, f) => { const k = f * G / sr, i = Math.floor(k); let v = 0; for (let j = i - 1; j <= i + 2; j++) v = Math.max(v, m[j] || 0); return v; };
    const sal = F.map(m => { let e = 1e-9; for (let k = 20; k < 1500; k++) e += m[k]; const s = new Float32Array(P); for (let i = 0; i < P; i++) { const f = hz(LOW + i, tune); for (let h = 1; h <= 5; h++) s[i] += Math.sqrt(at(m, f * h) / e) * .72 ** (h - 1); } const top = Math.max(...s) || 1; for (let i = 0; i < P; i++) s[i] /= top; return s; });
    const avg = new Float32Array(12); for (const s of sal) for (let i = 0; i < P; i++) avg[(LOW + i) % 12] += s[i] / sal.length; const am = Math.max(...avg) || 1;
    let sc = Float32Array.from({ length: P }, () => 0); const back = [], jump = 5; for (const s of sal) { let b = 0; for (let i = 1; i < P; i++) if (sc[i] > sc[b]) b = i; const n = new Float32Array(P), q = new Uint8Array(P); for (let i = 0; i < P; i++) { const stay = sc[i], go = sc[b] - jump; q[i] = stay >= go ? i : b; n[i] = Math.max(stay, go) + s[i] + .6 * avg[(LOW + i) % 12] / am - (LOW + i > 74 ? .12 : 0); } sc = n; back.push(q); }
    let i = 0; for (let k = 1; k < P; k++) if (sc[k] > sc[i]) i = k; const path = []; for (let t = back.length - 1; t >= 0; t--) { path.push(LOW + i); i = back[t][i]; } path.reverse(); const o = []; path.forEach((m, t) => { if (!o.length || o[o.length - 1].m !== m) o.push({ t: t ? t * HOPG / sr : 0, m }); }); return o;
  };
  // An electric guitar: a plucked string model held up by feedback, then overdrive, then a speaker cabinet and a little room.
  const biq = (type, f, q, gain, sr) => { const w = 2 * Math.PI * f / sr, a = Math.sin(w) / 2 / q, c = Math.cos(w), A = 10 ** (gain / 40), [b0, b1, b2, a0, a1, a2] = type === 'lp' ? [(1 - c) / 2, 1 - c, (1 - c) / 2, 1 + a, -2 * c, 1 - a] : type === 'hp' ? [(1 + c) / 2, -1 - c, (1 + c) / 2, 1 + a, -2 * c, 1 - a] : [1 + a * A, -2 * c, 1 - a * A, 1 + a / A, -2 * c, 1 - a / A]; let x1 = 0, x2 = 0, y1 = 0, y2 = 0; return x => { const y = (b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0; x2 = x1; x1 = x; y2 = y1; y1 = y; return y; }; };
  const TAIL = .3, play = (notes, dur, sr, tune, cents, seed) => {
    const n = Math.ceil((dur + TAIL) * sr), o = new Float32Array(n), N = 4096, d = new Float32Array(N); let r = seed; const rnd = () => (r = r * 16807 % 2147483647) / 1073741823.5 - 1;
    const pre = biq('hp', 160, .7, 0, sr), body = biq('pk', 900, .8, 5, sr), hp = biq('hp', 110, .7, 0, sr), low = biq('pk', 220, 1, 2, sr), pres = biq('pk', 2300, 1.1, 4, sr), l1 = biq('lp', 4300, .8, 0, sr), l2 = biq('lp', 4800, .6, 0, sr);
    let k = 0, per = 0, goal = 0, lp = 0, env = .02, last = 0, ring = 0, pick = 0, pl = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr; while (k < notes.length && notes[k].t <= t) { goal = sr / hz(notes[k].m, tune + cents / 100); if (!per) { per = goal; pick = Math.round(goal * 1.6); } else pick = Math.round(goal * .35); last = t; k++; }
      per += (goal - per) * .0011; const vib = t - last > .4 ? 1 + .0062 * Math.min(1, (t - last - .4) * 2) * Math.sin(2 * Math.PI * 5.3 * t) : 1, D = per * vib - .3, j = Math.floor(D), f = D - j, a = d[i - j & N - 1], b = d[i - j - 1 & N - 1], s = a * (1 - f) + b * f; let e = 0; if (pick > 0) { pick--; pl += (rnd() - pl) * .45; e = pl * .8; }
      lp = s * .7 + lp * .3; ring = Math.max(Math.abs(lp), ring * .9998); let y = lp * (ring > .3 || t - last < .3 ? .999 : 1.006) + e; d[i & N - 1] = y;
      let v = body(pre(y)); env = Math.max(Math.abs(v), env * .99993); v = v / Math.max(.0015, env); v = Math.tanh(v * 5.5 + .25) - .245; v = l2(l1(pres(low(hp(v)))));
      o[i] = v * Math.min(1, t / .004) * (t > dur ? Math.exp(-(t - dur) * 16) : 1) * Math.min(1, (dur + TAIL - t) / .03);
    }
    return o;
  };
  const guitar = (x, sr, tune, dur, out) => { // x is the song under the held note; the answer is as loud as the song there
    const notes = tune4(x, sr, tune), A = play(notes, dur, out, tune, 4, 11), B = play(notes, dur, out, tune, -4, 97), n = A.length, l = new Float32Array(n), r = new Float32Array(n), d1 = Math.round(out * .031), d2 = Math.round(out * .043), d3 = Math.round(out * .19); let e = 0, z = 1e-9;
    for (let i = 0; i < n; i++) { l[i] = A[i] * .8 + B[i] * .45 + .16 * (B[i - d1] || 0) + .1 * (l[i - d3] || 0); r[i] = B[i] * .8 + A[i] * .45 + .16 * (A[i - d2] || 0) + .1 * (r[i - d3] || 0); z += (l[i] ** 2 + r[i] ** 2) / 2; }
    for (const v of x) e += v * v; const g = Math.max(.02, Math.sqrt(e / x.length)) / Math.sqrt(z / n); for (let i = 0; i < n; i++) { const f = g * Math.min(1, (n - i) / (out * .02)); l[i] *= f; r[i] *= f; } return [l, r, notes];
  };
  onmessage = e => { const { id, L, R, sr, x, tune, dur, out } = e.data; try { if (x && dur == null) return postMessage({ id, l: tuning(x, sr) }); const [l, r, notes] = x ? guitar(x, sr, tune, dur, out) : lead(L, R, sr); postMessage({ id, l, r, notes }, [l.buffer, r.buffer]); } catch (q) { postMessage({ id, error: String(q.message || q) }); } };
} else {
  const FILE = document.currentScript.src, TILE = 4, EDGE = 8192;
  let worker = null, jobs = {}, jobN = 0, net = null, tiles = new Map(), tilesOf = null, live = [], pull = 0, keyDown = false, amt = 0;
  const stems = f => /^(guitar|bass|rhythm|keys|crowd|vocals(_\d)?|drums(_\d)?)\.(ogg|opus|mp3|wav|flac)$/i.test(f.name), ours = () => /^\s*fret_whammy\s*=/mi.test(ini || ''), ownGuitar = () => !ours() && extras.some(f => stems(f) && /^guitar\./i.test(f.name));
  const mode = () => !S ? '' : ownGuitar() ? 'lead' : S.wham === 'guitar' || S.wham === 'real' || S.wham === 'lead' || S.wham === 'all' ? S.wham : '';
  const ask = (m, move) => { if (!worker) { worker = new Worker(FILE); worker.onmessage = e => { const j = jobs[e.data.id]; delete jobs[e.data.id]; if (j) e.data.error ? j[1](new Error(e.data.error)) : j[0](e.data); }; worker.onerror = () => { for (const k in jobs) jobs[k][1](new Error('The whammy track could not be made.')); jobs = {}; worker = null; }; } return new Promise((ok, no) => { const id = ++jobN; jobs[id] = [ok, no]; worker.postMessage({ id, ...m }, move); }); };
  const split = async (L, R, sr) => { const r = await ask({ L, R, sr }, [L.buffer, R.buffer]); return [r.l, r.r]; };
  // ---- the guitar that plays along on held notes ----
  const mono = (b, s, z) => { const a = Math.max(0, Math.round(s * b.sampleRate)), e = Math.min(b.length, Math.round(z * b.sampleRate)), l = b.getChannelData(0), r = b.getChannelData(b.numberOfChannels - 1), o = new Float32Array(Math.max(64, e - a)); for (let i = a; i < e; i++) o[i - a] = (l[i] + r[i]) / 2; return o; };
  let tuned = null; const tuneOf = b => { if (!tuned || tuned.b !== b) { const x = mono(b, b.duration * .2, b.duration * .2 + 60); tuned = { b, p: ask({ x, sr: b.sampleRate }, [x.buffer]).then(r => r.l) }; } return tuned.p; };
  const strum = async (b, a, z, out) => { const tune = await tuneOf(b), x = mono(b, a - S.pad, z - S.pad); return ask({ x, sr: b.sampleRate, tune, dur: z - a, out }, [x.buffer]); };
  // Held notes on the open difficulty, in seconds. A chord is one; where two overlap, the later one takes over.
  const holds = () => { const o = []; for (const n of cur().n) if (n.l) { const a = M.sec(n.t), b = M.sec(n.t + n.l), p = o[o.length - 1]; if (p && a - p[0] < .02) { p[1] = Math.max(p[1], b); continue; } if (p && p[1] > a) p[1] = a; o.push([a, b]); } return o.filter(([a, b]) => b - a > .18); };
  const loud = () => ((S.gtr == null ? 50 : S.gtr) / 100) ** 1.5 * .9;
  const leadPart = async (b, from, n) => { // the singing and melody in one stretch of a song
    const a = Math.max(0, from - EDGE), z = Math.min(b.length, from + n + EDGE), L = b.getChannelData(0).slice(a, z), R = b.getChannelData(b.numberOfChannels - 1).slice(a, z), r = await split(L, R, b.sampleRate); return r.map(x => x.subarray(from - a, from - a + n));
  }
  // Where whammy works: every held note on any difficulty, in seconds.
  const spans = () => { const l = []; for (const k of DIFFS) for (const n of S.d[k].n) if (n.l) { const a = M.sec(n.t), b = M.sec(n.t + n.l); if (b - a > .18) l.push([a, b]); } l.sort((x, y) => x[0] - y[0]); const o = []; for (const [a, b] of l) { const p = o[o.length - 1]; if (p && a < p[1] + .3) p[1] = Math.max(p[1], b); else o.push([a, b]); } return o; }

  // ---- the song's own guitar, pulled out once per song and kept in this browser ----
  let real = null, digging = null; // real: { b: the song it belongs to, g: its guitar }
  const own2 = () => real && real.b === buf ? real.g : null;
  const level = b => { let e = 0, n = 0; for (let c = 0; c < b.numberOfChannels; c++) { const d = b.getChannelData(c); for (let i = 0; i < d.length; i += 5) { e += d[i] * d[i]; n++; } } return Math.sqrt(e / n); };
  const keepGuitar = async (id, g) => { if (!id) return; const o = new OfflineAudioContext(2, Math.ceil(g.duration * 48000), 48000), s = o.createBufferSource(); s.buffer = g; s.connect(o.destination); s.start(); const r = await o.startRendering(), d = await opusBytes(r); let f = d && new Blob([d]); if (f) try { await decode(f); } catch { f = null; } put('g:' + id, { blob: f || new Blob([wavBytes(g)]), len: g.length }); };
  let looked = null; const lookUp = async () => { if (!buf || own2() || looked === buf) return; const b = buf, id = sid; looked = b; const x = id && await get('g:' + id); if (!x) return; try { const g = await decode(x.blob); if (buf === b && Math.abs(g.length - x.len) < 5000) { real = { b, g }; seen = ''; whamSync(); } } catch { } };
  const dig = () => {
    if (digging || !buf) return; const b = buf, id = isDemo ? null : sid, job = digging = { b, p: 0, m: 'Getting ready' }; const L = b.getChannelData(0), R = b.getChannelData(b.numberOfChannels - 1);
    const end = m => { digging = null; clearTimeout(job.t); job.w && job.w.terminate(); seen = ''; whamSync(); if (m) say(m, 8000); }; job.stop = () => end();
    const run = gpu => { const w = job.w = new Worker('separate.js' + FILE.slice(FILE.indexOf('?'))); w.onerror = () => end('The guitar finder could not start in this browser. Try Chrome or Edge on a computer.');
      w.onmessage = async e => { const d = e.data; if (digging !== job) return; if (d.m) { if (gpu && d.p >= .16) { clearTimeout(job.t); job.t = setTimeout(() => { if (digging === job && job.w === w) { w.terminate(); run(false); } }, 60000); } job.p = d.p; job.m = d.m; seen = ''; return whamSync(); } if (d.retry) { clearTimeout(job.t); w.terminate(); return run(false); } if (d.error) return end(d.error); const g = new AudioBuffer({ length: b.length, numberOfChannels: 2, sampleRate: b.sampleRate }); g.getChannelData(0).set(d.L); g.getChannelData(1).set(d.R); if (buf === b) { if (src) stop(); real = { b, g }; } end(buf === b ? 'The guitar is ready. Press Play and whammy on a held note.' : 'The guitar for your other song is ready.'); keepGuitar(id, g).catch(() => { }); };
      const l = L.slice(), r = R.slice(); w.postMessage({ L: l, R: r, gpu, url: 'guitar-model.onnx' }, [l.buffer, r.buffer]); };
    (async () => { let gpu = false; try { gpu = !!(navigator.gpu && await navigator.gpu.requestAdapter()); } catch { } if (digging === job) run(gpu); })(); seen = ''; whamSync();
  };

  // ---------- in Fret ----------
  const engine = async () => { if (net && net.ac === ac) return net; if (!ac.audioWorklet) return null; const c = ac; try { await c.audioWorklet.addModule(FILE); } catch { return null; } if (c !== ac) return null; if (net && net.ac === ac) return net; const bus = c.createGain(), neg = c.createGain(), gate = c.createGain(), bend = new AudioWorkletNode(c, 'fret-bend', { outputChannelCount: [2] }); neg.gain.value = -1; gate.gain.value = 0; bus.connect(neg).connect(gate); bus.connect(bend).connect(gate); gate.connect(gS); return net = { ac: c, bus, neg, gate, bend: bend.parameters.get('bend') }; }
  window.whamStart = async () => { if (!mode()) return; const s = src, n = await engine(); if (!n || src !== s || !src) return; s.wham = mode(); const add = s.wham === 'guitar'; n.neg.gain.value = add ? 0 : -1; n.bus.gain.value = add ? loud() : 1; n.gate.gain.cancelScheduledValues(0); n.gate.gain.value = add ? 1 : 0; if (s.wham === 'all') s.connect(n.bus); if (s.wham === 'real' && own2()) { const x = ac.createBufferSource(), o = s0 - S.pad, late = Math.max(0, ac.currentTime + .02 - t0), from = o + late * rate; x.buffer = own2(); x.playbackRate.value = rate; x.connect(n.bus); if (from < 0) x.start(t0 - o / rate); else x.start(t0 + late, from); live.push(x); } };
  window.whamStop = () => { for (const x of live) { try { x.stop(); } catch { } } live = []; amt = 0; if (net) { net.gate.gain.cancelScheduledValues(0); net.gate.gain.value = 0; } };
  const heldNow = () => cur().n.some(n => n.l && M.sec(n.t) <= now + .02 && M.sec(n.t + n.l) > now);
  const sound = (t, a, s) => { if (t.b && t.by !== s) { t.by = s; const x = ac.createBufferSource(), when = t0 + (a - s0) / rate, late = ac.currentTime + .005 - when; x.buffer = t.b; x.playbackRate.value = rate; x.connect(net.bus); if (late > 0) { if (late * rate < t.b.duration) x.start(when + late, late * rate); } else x.start(when); live.push(x); x.onended = () => live = live.filter(y => y !== x); } };
  window.whamTick = at => {
    const want = keyDown ? 1 : pull, on = want > .02 && heldNow(); amt += ((on ? want : 0) - amt) * .35; if (amt < .004) amt = 0; if (!net || !src || !src.wham) return;
    if (src.wham !== 'guitar') net.gate.gain.setTargetAtTime(on ? 1 : 0, ac.currentTime, on ? .012 : .05); net.bend.setTargetAtTime(want * 2, ac.currentTime, .02);
    if (src.wham === 'guitar') { if (Object.keys(liveKeys).length || drag) return; if (tilesOf !== buf) { tiles.clear(); tilesOf = buf; } const s = src, song = buf;
      for (const [a, z] of holds()) { if (z < at || a > at + 5 * rate) continue; const k = a.toFixed(3) + '-' + z.toFixed(3); let t = tiles.get(k); if (!t) { t = { b: null, by: null }; tiles.set(k, t); if (tiles.size > 24) tiles.delete(tiles.keys().next().value); strum(buf, a, z, buf.sampleRate).then(r => { if (buf !== song) return; const x = ac.createBuffer(2, r.l.length, buf.sampleRate); x.getChannelData(0).set(r.l); x.getChannelData(1).set(r.r); t.b = x; }).catch(() => { }); } sound(t, a, s); }
      return; }
    if (src.wham !== 'lead') return; if (tilesOf !== buf) { tiles.clear(); tilesOf = buf; }
    const o = at - S.pad, w = cur().n, s = src; for (let i = Math.max(0, Math.floor(o / TILE)); i * TILE < Math.min(buf.duration, o + 5 * rate); i++) {
      let t = tiles.get(i); const a = i * TILE + S.pad, z = a + TILE;
      if (!t) { if (!w.some(n => n.l && M.sec(n.t) < z && M.sec(n.t + n.l) > a)) continue; t = { b: null, by: null }; tiles.set(i, t); if (tiles.size > 8) tiles.delete(tiles.keys().next().value); const from = Math.round(i * TILE * buf.sampleRate), n = Math.min(buf.length, Math.round((i + 1) * TILE * buf.sampleRate)) - from; const song = buf; leadPart(buf, from, n).then(r => { if (buf !== song) return; const x = ac.createBuffer(2, n, buf.sampleRate); x.getChannelData(0).set(r[0]); x.getChannelData(1).set(r[1]); t.b = x; }).catch(() => { }); }
      sound(t, a, s);
    }
  };
  // a held note's tail wiggles while it is being bent
  window.whamTail = (c, px, tw, a, b) => { if (!amt || !src) return false; a = Math.min(a, geo.line); if (a - b < 4) return false; const t = performance.now() / 45; c.beginPath(); for (let y = a; y >= b; y -= 4) c.lineTo(px - tw / 2 + Math.sin(y / 9 + t) * 7 * amt * Math.min(1, (y - b) / 30), y); for (let y = b; y <= a; y += 4) c.lineTo(px + tw / 2 + Math.sin(y / 9 + t) * 7 * amt * Math.min(1, (y - b) / 30), y); c.closePath(); c.fill(); return true; };
  const bar = $('wham'), knob = bar.firstElementChild, show = () => { knob.style.transform = `translateY(${(keyDown ? 1 : pull) * 34}px)`; bar.classList.toggle('on', keyDown || pull > 0); };
  let grab = null; const hint = () => { if (!src) say('Press Play, then whammy while a held note is on the line.', 3000); };
  bar.addEventListener('pointerdown', e => { e.preventDefault(); bar.setPointerCapture(e.pointerId); grab = { id: e.pointerId, y: e.clientY }; pull = .5; hint(); show(); });
  bar.addEventListener('pointermove', e => { if (grab && e.pointerId === grab.id) { pull = Math.max(0, Math.min(1, .5 + (e.clientY - grab.y) / 60)); show(); } });
  for (const k of ['pointerup', 'pointercancel', 'lostpointercapture']) bar.addEventListener(k, () => { grab = null; pull = 0; show(); }); bar.addEventListener('contextmenu', e => e.preventDefault());
  addEventListener('keydown', e => { if (e.key.toLowerCase() !== 'w' || e.ctrlKey || e.metaKey || e.altKey || !mode() || $('guide').open || !$('cal').hidden || e.target.matches('input:not([type=range]), select, textarea')) return; if (!e.repeat) { keyDown = true; hint(); show(); } e.preventDefault(); });
  const letGo = () => { if (keyDown) { keyDown = false; show(); } }; addEventListener('keyup', e => { if (e.key.toLowerCase() === 'w') letGo(); }); addEventListener('blur', letGo);
  let seen = ''; window.whamSync = () => {
    const own = ownGuitar(), m = mode(), n = spans().length, k = [own, m, n, diff, sid, m === 'real' && [!!own2(), digging && digging.p, digging && digging.b === buf].join(), S.gtr, m === 'guitar' && holds().length].join(); if (k === seen) return; seen = k; bar.hidden = !m;
    document.querySelectorAll('#whamMode button').forEach(b => { b.setAttribute('aria-pressed', b.dataset.w === m); b.disabled = own; });
    const no = (m === 'guitar' ? holds().length : n) ? '' : ' There are no held notes yet, so there is nothing to bend.'; $('gtrRow').hidden = m !== 'guitar'; { const g = m === 'real' && !own, done = own2(), here = digging && digging.b === buf; if (g && !done && !here) lookUp(); $('digB').hidden = !g || !!done; $('digB').textContent = here ? 'Stop' : 'Pull out the guitar'; $('digB').className = here ? 'full' : 'full main'; $('digB').disabled = !!digging && !here; $('digP').hidden = !g || !here; $('digP').value = here ? digging.p : 0; $('digT').textContent = !g ? '' : done ? (level(done) < level(buf) * .16 ? 'There is not much guitar in this song. Added guitar may work better here.' : 'The guitar is ready.') : here ? `${digging.m}, ${Math.round(digging.p * 100)}%. You can keep working, just leave this page open.` : digging ? 'Fret is still pulling the guitar out of another song.' : 'Do this once per song. It can take a few minutes, and a computer works best. The first time also downloads up to 60 MB.'; } $('gtr').value = S.gtr == null ? 50 : S.gtr; paintRanges();
    $('whamT').textContent = own ? 'This song has its own guitar track, so Clone Hero already bends it.' : !m ? 'Bend the sound with your whammy bar on held notes, in Fret and in Clone Hero.' : { real: 'Bends the song\u2019s own guitar and leaves everything else steady. Keys and synths can come along with it.', guitar: 'Adds a guitar that plays the tune on your held notes. The whammy bends the guitar, and the song itself never changes.', lead: 'Bends the singing and melody. Drums and bass stay steady.', all: 'Bends everything you hear.' }[m] + no;
    $('whamN').textContent = !m || own ? '' : m === 'guitar' ? `The guitar follows the held notes on ${diff}, the difficulty that is open.` : m === 'real' ? 'In Clone Hero, a miss can cut out the guitar until your next hit, like in Guitar Hero.' : 'In Clone Hero, a miss can cut out the part that bends until your next hit.';
  };
  document.querySelectorAll('#whamMode button').forEach(b => b.onclick = () => { if (mode() === b.dataset.w) return; const on = !!src; if (on) stop(); change(() => S.wham = b.dataset.w || 'off'); try { localStorage.setItem('fret-wham', S.wham); } catch { } if (on) play(); });
  $('gtr').oninput = () => { S.gtr = +$('gtr').value; if (net && src && src.wham === 'guitar') net.bus.gain.setTargetAtTime(loud(), ac.currentTime, .02); keep(); };
  $('digB').onclick = () => { if (digging && digging.b === buf) digging.stop(); else dig(); };
  window.whamNew = () => { try { const w = localStorage.getItem('fret-wham'); if (w === 'guitar' || w === 'real' || w === 'lead' || w === 'all') S.wham = w; } catch { } };

  // ---------- songs that come as several tracks ----------
  window.whamMix = async (b, rest, txt) => { const added = /^\s*fret_whammy\s*=\s*guitar/mi.test(txt || ''), l = rest.filter(f => stems(f) && !(added && /^guitar\./i.test(f.name))); if (!l.length) return b; const all = [b]; for (const f of l) { try { all.push(await decode(f)); } catch { } } const at = l.findIndex(f => /^guitar\./i.test(f.name)); const o = new AudioBuffer({ length: Math.max(...all.map(x => x.length)), numberOfChannels: 2, sampleRate: b.sampleRate }); for (const x of all) for (let c = 0; c < 2; c++) { const d = o.getChannelData(c), s = x.getChannelData(Math.min(c, x.numberOfChannels - 1)); for (let i = 0; i < s.length; i++) d[i] += s[i]; } if (/^\s*fret_whammy\s*=\s*real/mi.test(txt || '') && at >= 0 && all.length === l.length + 1) { const g = new AudioBuffer({ length: o.length, numberOfChannels: 2, sampleRate: o.sampleRate }), x = all[at + 1]; for (let c = 0; c < 2; c++) g.getChannelData(c).set(x.getChannelData(Math.min(c, x.numberOfChannels - 1))); real = { b: o, g }; } return o; };
  window.whamRead = () => { const m = (ini || '').match(/^\s*fret_whammy\s*=\s*(guitar|real|lead|all)(?:\s+(\d+))?/mi); if (m) { S.wham = m[1].toLowerCase(); if (m[2]) S.gtr = Math.min(100, +m[2]); } };

  // ---------- in the export ----------
  window.whamPlan = () => { const own = ownGuitar(), many = extras.some(stems); return { stems, own, mark: S.wham === 'guitar' ? 'guitar ' + (S.gtr == null ? 50 : S.gtr) : S.wham === 'all' ? 'all' : S.wham === 'real' ? 'real' : 'lead', mine: ours(), add: mode() === 'guitar', remix: many && !own && ours() && !/^\s*fret_whammy\s*=\s*guitar/mi.test(ini), make: !!mode() && (mode() !== 'real' || !!own2()) && (mode() === 'guitar' ? holds() : spans()).length > 0, wait: mode() === 'real' && !own && !own2() }; };
  // The added guitar as a track of its own. The song stays exactly as it is.
  window.whamGuitar = async progress => { const sr = 48000, g = new AudioBuffer({ length: Math.ceil((buf.duration + S.pad) * sr), numberOfChannels: 2, sampleRate: sr }), l = holds(), v = loud(); let k = 0; for (const [a, z] of l) { const r = await strum(buf, a, z, sr), at = Math.round(a * sr); [r.l, r.r].forEach((x, c) => { const d = g.getChannelData(c); for (let i = 0; i < x.length && at + i < d.length; i++) d[at + i] += x[i] * v; }); progress(++k / l.length); } return g; };
  // Moves what should bend out of the song and onto its own track. Played together the two are the song again.
  window.whamStems = async (r, progress) => {
    if (mode() === 'real') { const o = new OfflineAudioContext(2, r.length, r.sampleRate), s = o.createBufferSource(); s.buffer = own2(); s.connect(o.destination); if (S.pad >= 0) s.start(S.pad); else s.start(0, -S.pad); const g = await o.startRendering(); for (let c = 0; c < 2; c++) { const d = g.getChannelData(c), x = r.getChannelData(c); for (let i = 0; i < x.length; i++) x[i] -= d[i]; } progress(1); return g; }
    const m = mode(), sr = r.sampleRate, g = new AudioBuffer({ length: r.length, numberOfChannels: 2, sampleRate: sr }), l = spans(), IN = .012, OUT = .09, total = l.reduce((s, x) => s + x[1] - x[0], 0) || 1; let done = 0;
    for (const [a, b] of l) for (let from = Math.max(0, Math.round((a - IN) * sr)), end = Math.min(r.length, Math.round((b + OUT) * sr)); from < end;) {
      const n = Math.min(end - from, sr * 12), x = m === 'all' ? [0, 1].map(c => r.getChannelData(c).slice(from, from + n)) : await leadPart(r, from, n);
      for (let c = 0; c < 2; c++) { const d = g.getChannelData(c); for (let i = 0; i < n; i++) { const t = (from + i) / sr, e = Math.max(0, Math.min(1, (t - a + IN) / IN, (b + OUT - t) / OUT)), v = x[c][i] * e; d[from + i] = v; } }
      from += n; done += n / sr; progress(Math.min(1, done / total));
    }
    for (let c = 0; c < 2; c++) { const d = g.getChannelData(c), s = r.getChannelData(c); for (let i = 0; i < s.length; i++) s[i] -= d[i]; }
    return g;
  };
  if (S) whamSync();
}

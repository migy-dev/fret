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
  onmessage = e => { const { id, L, R, sr } = e.data; try { const [l, r] = lead(L, R, sr); postMessage({ id, l, r }, [l.buffer, r.buffer]); } catch (x) { postMessage({ id, error: String(x.message || x) }); } };
} else {
  const FILE = document.currentScript.src, TILE = 4, EDGE = 8192;
  let worker = null, jobs = {}, jobN = 0, net = null, tiles = new Map(), tilesOf = null, live = [], pull = 0, keyDown = false, amt = 0;
  const stems = f => /^(guitar|bass|rhythm|keys|crowd|vocals(_\d)?|drums(_\d)?)\.(ogg|opus|mp3|wav|flac)$/i.test(f.name), ours = () => /^\s*fret_whammy\s*=/mi.test(ini || ''), ownGuitar = () => !ours() && extras.some(f => stems(f) && /^guitar\./i.test(f.name));
  const mode = () => !S ? '' : ownGuitar() ? 'lead' : S.wham === 'lead' || S.wham === 'all' ? S.wham : '';
  const split = (L, R, sr) => { if (!worker) { worker = new Worker(FILE); worker.onmessage = e => { const j = jobs[e.data.id]; delete jobs[e.data.id]; if (j) e.data.error ? j[1](new Error(e.data.error)) : j[0]([e.data.l, e.data.r]); }; worker.onerror = () => { for (const k in jobs) jobs[k][1](new Error('The whammy track could not be made.')); jobs = {}; worker = null; }; } return new Promise((ok, no) => { const id = ++jobN; jobs[id] = [ok, no]; worker.postMessage({ id, L, R, sr }, [L.buffer, R.buffer]); }); }
  const leadPart = async (b, from, n) => { // the singing and melody in one stretch of a song
    const a = Math.max(0, from - EDGE), z = Math.min(b.length, from + n + EDGE), L = b.getChannelData(0).slice(a, z), R = b.getChannelData(b.numberOfChannels - 1).slice(a, z), r = await split(L, R, b.sampleRate); return r.map(x => x.subarray(from - a, from - a + n));
  }
  // Where whammy works: every held note on any difficulty, in seconds.
  const spans = () => { const l = []; for (const k of DIFFS) for (const n of S.d[k].n) if (n.l) { const a = M.sec(n.t), b = M.sec(n.t + n.l); if (b - a > .18) l.push([a, b]); } l.sort((x, y) => x[0] - y[0]); const o = []; for (const [a, b] of l) { const p = o[o.length - 1]; if (p && a < p[1] + .3) p[1] = Math.max(p[1], b); else o.push([a, b]); } return o; }

  // ---------- in Fret ----------
  const engine = async () => { if (net && net.ac === ac) return net; if (!ac.audioWorklet) return null; const c = ac; try { await c.audioWorklet.addModule(FILE); } catch { return null; } if (c !== ac) return null; if (net && net.ac === ac) return net; const bus = c.createGain(), neg = c.createGain(), gate = c.createGain(), bend = new AudioWorkletNode(c, 'fret-bend', { outputChannelCount: [2] }); neg.gain.value = -1; gate.gain.value = 0; bus.connect(neg).connect(gate); bus.connect(bend).connect(gate); gate.connect(gS); return net = { ac: c, bus, gate, bend: bend.parameters.get('bend') }; }
  window.whamStart = async () => { if (!mode()) return; const s = src, n = await engine(); if (!n || src !== s || !src) return; s.wham = mode(); if (s.wham === 'all') s.connect(n.bus); };
  window.whamStop = () => { for (const x of live) { try { x.stop(); } catch { } } live = []; amt = 0; if (net) { net.gate.gain.cancelScheduledValues(0); net.gate.gain.value = 0; } };
  const heldNow = () => cur().n.some(n => n.l && M.sec(n.t) <= now + .02 && M.sec(n.t + n.l) > now);
  window.whamTick = at => {
    const want = keyDown ? 1 : pull, on = want > .02 && heldNow(); amt += ((on ? want : 0) - amt) * .35; if (amt < .004) amt = 0; if (!net || !src || !src.wham) return;
    net.gate.gain.setTargetAtTime(on ? 1 : 0, ac.currentTime, on ? .012 : .05); net.bend.setTargetAtTime(want * 2, ac.currentTime, .02);
    if (src.wham !== 'lead') return; if (tilesOf !== buf) { tiles.clear(); tilesOf = buf; }
    const o = at - S.pad, w = cur().n, s = src; for (let i = Math.max(0, Math.floor(o / TILE)); i * TILE < Math.min(buf.duration, o + 5 * rate); i++) {
      let t = tiles.get(i); const a = i * TILE + S.pad, z = a + TILE;
      if (!t) { if (!w.some(n => n.l && M.sec(n.t) < z && M.sec(n.t + n.l) > a)) continue; t = { b: null, by: null }; tiles.set(i, t); if (tiles.size > 8) tiles.delete(tiles.keys().next().value); const from = Math.round(i * TILE * buf.sampleRate), n = Math.min(buf.length, Math.round((i + 1) * TILE * buf.sampleRate)) - from; const song = buf; leadPart(buf, from, n).then(r => { if (buf !== song) return; const x = ac.createBuffer(2, n, buf.sampleRate); x.getChannelData(0).set(r[0]); x.getChannelData(1).set(r[1]); t.b = x; }).catch(() => { }); }
      if (t.b && t.by !== s) { t.by = s; const x = ac.createBufferSource(), when = t0 + (a - s0) / rate, late = ac.currentTime + .005 - when; x.buffer = t.b; x.playbackRate.value = rate; x.connect(net.bus); if (late > 0) { if (late * rate < t.b.duration) x.start(when + late, late * rate); } else x.start(when); live.push(x); x.onended = () => live = live.filter(y => y !== x); }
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
    const own = ownGuitar(), m = mode(), n = spans().length, k = [own, m, n].join(); if (k === seen) return; seen = k; bar.hidden = !m;
    document.querySelectorAll('#whamMode button').forEach(b => { b.setAttribute('aria-pressed', b.dataset.w === m); b.disabled = own; });
    $('whamT').textContent = own ? 'This song has its own guitar track, so Clone Hero already bends it.' : !m ? 'Bend the sound with your whammy bar on held notes, in Fret and in Clone Hero.' : (m === 'lead' ? 'Bends the singing and melody. Drums and bass stay steady.' : 'Bends everything you hear.') + (n ? '' : ' This chart has no held notes yet, so there is nothing to bend.');
    $('whamN').textContent = !m || own ? '' : 'In Clone Hero, a miss can cut out the part that bends until your next hit.';
  };
  document.querySelectorAll('#whamMode button').forEach(b => b.onclick = () => { if (mode() === b.dataset.w) return; const on = !!src; if (on) stop(); change(() => S.wham = b.dataset.w || 'off'); try { localStorage.setItem('fret-wham', S.wham); } catch { } if (on) play(); });
  window.whamNew = () => { try { const w = localStorage.getItem('fret-wham'); if (w === 'lead' || w === 'all') S.wham = w; } catch { } };

  // ---------- songs that come as several tracks ----------
  window.whamMix = async (b, rest) => { const l = rest.filter(stems); if (!l.length) return b; const all = [b]; for (const f of l) { try { all.push(await decode(f)); } catch { } } const o = new AudioBuffer({ length: Math.max(...all.map(x => x.length)), numberOfChannels: 2, sampleRate: b.sampleRate }); for (const x of all) for (let c = 0; c < 2; c++) { const d = o.getChannelData(c), s = x.getChannelData(Math.min(c, x.numberOfChannels - 1)); for (let i = 0; i < s.length; i++) d[i] += s[i]; } return o; };
  window.whamRead = () => { const m = (ini || '').match(/^\s*fret_whammy\s*=\s*(lead|all)/mi); if (m) S.wham = m[1].toLowerCase(); };

  // ---------- in the export ----------
  window.whamPlan = () => { const own = ownGuitar(), many = extras.some(stems); return { stems, own, mark: S.wham === 'all' ? 'all' : 'lead', remix: many && !own && ours(), make: !!mode() && spans().length > 0 }; };
  // Moves what should bend out of the song and onto its own track. Played together the two are the song again.
  window.whamStems = async (r, progress) => {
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

// Pulls the guitar (and keys that play like one) out of a finished song. Runs as a Web Worker; no audio leaves the device.
// The model is "other" from KUIELab-MDX-Net (MIT License, Copyright KUIELab), run with ONNX Runtime Web (MIT License, Microsoft).
const LIB = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/';
const N = 8192, HOP = 1024, BINS = 2048, T = 256, C = HOP * (T - 1), TRIM = N / 2, GEN = C - 2 * TRIM;
const cos = new Float64Array(N / 2), sin = new Float64Array(N / 2), rev = new Uint16Array(N), win = new Float32Array(N);
for (let i = 0; i < N / 2; i++) { cos[i] = Math.cos(2 * Math.PI * i / N); sin[i] = Math.sin(2 * Math.PI * i / N); }
for (let i = 0; i < N; i++) { let r = 0; for (let b = 0, x = i; b < 13; b++, x >>= 1) r = r << 1 | x & 1; rev[i] = r; win[i] = .5 - .5 * Math.cos(2 * Math.PI * i / N); }
function fft(a, b) { for (let i = 0; i < N; i++) { const j = rev[i]; if (j > i) { let t = a[i]; a[i] = a[j]; a[j] = t; t = b[i]; b[i] = b[j]; b[j] = t; } } for (let s = 2; s <= N; s <<= 1) { const h = s >> 1, k = N / s; for (let i = 0; i < N; i += s) for (let j = 0, w = 0; j < h; j++, w += k) { const u = i + j, v = u + h, x = a[v] * cos[w] + b[v] * sin[w], y = b[v] * cos[w] - a[v] * sin[w]; a[v] = a[u] - x; b[v] = b[u] - y; a[u] += x; b[u] += y; } } }
const env = new Float32Array(C + N); for (let t = 0; t < T; t++) for (let i = 0; i < N; i++) env[t * HOP + i] += win[i] * win[i];
async function start(buf, gpu) {
  if (!self.ort) importScripts(LIB + (gpu ? 'ort.webgpu.min.js' : 'ort.wasm.min.js')); ort.env.wasm.wasmPaths = LIB; ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1; ort.env.logLevel = 'error';
  return ort.InferenceSession.create(buf, { executionProviders: [gpu ? 'webgpu' : 'wasm'], graphOptimizationLevel: 'all' });
}
async function model(url) { // download, with progress
  const r = await fetch(url); if (!r.ok) throw new Error('The guitar finder could not be downloaded. Check your connection and try again.'); const all = +r.headers.get('content-length') || 29703204, rd = r.body.getReader(), l = []; let n = 0;
  for (;;) { const { done, value } = await rd.read(); if (done) break; l.push(value); n += value.length; postMessage({ m: 'Downloading the guitar finder', p: Math.min(1, n / all) * .15 }); } const u = new Uint8Array(n); let o = 0; for (const x of l) { u.set(x, o); o += x.length; } return u;
}
onmessage = async e => {
  const { L, R, gpu, url } = e.data;
  try {
    const u = await model(url); postMessage({ m: 'Getting ready', p: .16 }); let s; try { s = await start(u, gpu); } catch (x) { if (gpu) return postMessage({ retry: String(x.message || x) }); throw new Error('This browser could not run the guitar finder. Try Chrome or Edge on a computer.'); }
    const n = L.length, oL = new Float32Array(n), oR = new Float32Array(n), a = new Float64Array(N), b = new Float64Array(N), x = new Float32Array(4 * BINS * T), rounds = Math.ceil(n / GEN), F = BINS * T;
    for (let q = 0; q < rounds; q++) {
      const at = q * GEN - TRIM, get = (c, i) => { if (i < 0) i = -i; if (i >= C) i = 2 * C - 2 - i; const k = at + i; return k >= 0 && k < n ? c[k] : 0; };
      for (let t = 0; t < T; t++) { for (let i = 0; i < N; i++) { const k = t * HOP + i - N / 2; a[i] = get(L, k) * win[i]; b[i] = get(R, k) * win[i]; } fft(a, b); for (let k = 0; k < BINS; k++) { const m = N - k & N - 1, p = k * T + t; x[p] = (a[k] + a[m]) / 2; x[F + p] = (b[k] - b[m]) / 2; x[2 * F + p] = (b[k] + b[m]) / 2; x[3 * F + p] = (a[m] - a[k]) / 2; } }
      const res = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', x, [1, 4, BINS, T]) }), out = res[s.outputNames[0]], y = out.data; if (!Number.isFinite(y[F + 77]) || !Number.isFinite(y[5])) { if (gpu) return postMessage({ retry: 'bad numbers' }); throw new Error('This device could not work out the guitar.'); }
      if (gpu && !q) { let i2 = 0, o2 = 0; for (let i = 0; i < x.length; i += 7) { i2 += x[i] * x[i]; o2 += y[i] * y[i]; } if (o2 > i2 * 2) return postMessage({ retry: 'too loud' }); }
      const rL = new Float32Array(C + N), rR = new Float32Array(C + N);
      for (let t = 0; t < T; t++) { a.fill(0); b.fill(0); for (let k = 0; k < BINS; k++) { const p = k * T + t, lr = y[p], li = k ? y[F + p] : 0, rr = y[2 * F + p], ri = k ? y[3 * F + p] : 0; a[k] = lr - ri; b[k] = li + rr; if (k) { a[N - k] = lr + ri; b[N - k] = rr - li; } } fft(b, a); for (let i = 0; i < N; i++) { const w = win[i] / N; rL[t * HOP + i] += a[i] * w; rR[t * HOP + i] += b[i] * w; } }
      for (let i = TRIM; i < C - TRIM; i++) { const k = at + i; if (k >= 0 && k < n) { const v = Math.max(1e-8, env[i + N / 2]); oL[k] = rL[i + N / 2] / v; oR[k] = rR[i + N / 2] / v; } }
      out.dispose && out.dispose(); postMessage({ m: 'Pulling out the guitar', p: .17 + .83 * (q + 1) / rounds });
    }
    postMessage({ L: oL, R: oR }, [oL.buffer, oR.buffer]);
  } catch (x) { postMessage({ error: String(x && x.message || x) }); }
};

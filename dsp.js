// Listens to a song. Runs as a Web Worker: finds the beat, the drum hits and the lead melody.
// Input: left/right samples at 22050 Hz. All times returned are seconds from the start of the audio file.
const SR = 22050, HOP = 256, FPS = SR / HOP;
const LAG = 0.002; // measured offset between a flux peak and the true attack

function makeFFT(n) {
  const rev = new Uint32Array(n), bits = Math.log2(n), cos = new Float64Array(n / 2), sin = new Float64Array(n / 2);
  for (let i = 0; i < n; i++) { let r = 0; for (let b = 0; b < bits; b++) if (i >> b & 1) r |= 1 << (bits - 1 - b); rev[i] = r; }
  for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos(2 * Math.PI * i / n); sin[i] = Math.sin(2 * Math.PI * i / n); }
  return (re, im) => {
    for (let i = 0; i < n; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let s = 2; s <= n; s <<= 1) {
      const h = s >> 1, st = n / s;
      for (let i = 0; i < n; i += s) for (let k = 0, w = 0; k < h; k++, w += st) {
        const a = i + k, b = a + h, xr = re[b] * cos[w] + im[b] * sin[w], xi = im[b] * cos[w] - re[b] * sin[w];
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
      }
    }
  };
}

// Magnitudes of the sound panned to the middle (where the voice usually sits) and of everything.
function stft(L, R, N, progress, keep) { // keep: how many frequency rows to store (saves memory on tablets)
  const fft = makeFFT(N), F = Math.floor(L.length / HOP) + 1, B = keep || N / 2 + 1;
  const all = new Float32Array(F * B), mid = new Float32Array(F * B), re = new Float64Array(N), im = new Float64Array(N);
  const win = new Float64Array(N).map((_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N));
  for (let f = 0; f < F; f++) {
    const o = f * HOP - N / 2;
    for (let i = 0; i < N; i++) { const j = o + i, ok = j >= 0 && j < L.length; re[i] = ok ? L[j] * win[i] : 0; im[i] = ok ? R[j] * win[i] : 0; }
    fft(re, im);
    for (let k = 0; k < B; k++) {
      const m = (N - k) % N;
      const lr = (re[k] + re[m]) / 2, li = (im[k] - im[m]) / 2, rr = (im[k] + im[m]) / 2, ri = (re[m] - re[k]) / 2;
      const l2 = lr * lr + li * li, r2 = rr * rr + ri * ri, sr = lr + rr, si = li + ri, dr = lr - rr, di = li - ri;
      const c = Math.sqrt(sr * sr + si * si) / 2, d = Math.sqrt(dr * dr + di * di) / 2;
      all[f * B + k] = Math.sqrt((l2 + r2) / 2);
      mid[f * B + k] = Math.max(0, c - 1.2 * d);
    }
    if (progress && f % 2000 === 0) progress(f / F);
  }
  return { all, mid, F, B, N };
}

const tmp = new Float32Array(17);
function median(get, n) {
  for (let i = 0; i < n; i++) { const v = get(i); let j = i - 1; while (j >= 0 && tmp[j] > v) { tmp[j + 1] = tmp[j]; j--; } tmp[j + 1] = v; }
  return tmp[n >> 1];
}

function pct(a, p) { const s = Float32Array.from(a).sort(); return s[Math.min(s.length - 1, Math.floor(p * s.length))] || 0; }
function smoothMean(a, w) {
  const c = new Float64Array(a.length + 1), o = new Float32Array(a.length);
  for (let i = 0; i < a.length; i++) c[i + 1] = c[i] + a[i];
  for (let i = 0; i < a.length; i++) { const x = Math.max(0, i - w), y = Math.min(a.length, i + w + 1); o[i] = (c[y] - c[x]) / (y - x); }
  return o;
}
// Peaks as {t, s}: s is 1 for a typical strong hit.
function peaks(env, k, floor) {
  const m = smoothMean(env, Math.round(FPS * 0.6)), out = [], pre = [];
  for (let i = 1; i < env.length - 1; i++) {
    let top = true; for (let j = Math.max(0, i - 4); j <= Math.min(env.length - 1, i + 4); j++) if (env[j] > env[i]) { top = false; break; }
    if (top && env[i] > m[i] * k && env[i] > 1e-6) pre.push(i);
  }
  const ref = pct(pre.map(i => env[i]), 0.85) || 1;
  for (const i of pre) {
    const s = env[i] / ref; if (s < floor) continue;
    const a = env[i - 1], b = env[i], c = env[i + 1], d = a - 2 * b + c, off = d ? 0.5 * (a - c) / d : 0;
    const t = (i + off) / FPS + LAG;
    if (out.length && t - out[out.length - 1].t < 0.05) { if (s > out[out.length - 1].s) out[out.length - 1] = { t, s }; } else out.push({ t, s });
  }
  return out;
}

function findBeats(env, low, snare, chromaChange, dur) {
  const F = env.length, m = smoothMean(env, Math.round(FPS * 0.4)), e = new Float32Array(F);
  for (let i = 0; i < F; i++) e[i] = Math.max(0, env[i] - m[i]);
  const mag = (f, a, b) => { let x = 0, y = 0; const w = 2 * Math.PI * f / FPS, c = Math.cos(w), s = Math.sin(w); let cr = Math.cos(w * a), ci = Math.sin(w * a);
    for (let i = a; i < b; i++) { x += e[i] * cr; y += e[i] * ci; const n = cr * c - ci * s; ci = cr * s + ci * c; cr = n; } return [x, y]; };
  const hyp = v => Math.hypot(v[0], v[1]);
  // coarse tempo: strength of each pulse rate, window by window
  const W = Math.min(F, Math.round(FPS * 10)), wins = []; for (let a = 0; a + W <= F; a += W >> 1) wins.push(a); if (!wins.length) wins.push(0);
  const rates = []; for (let b = 60; b <= 205; b *= 1.006) rates.push(b);
  const prior = b => Math.exp(-0.5 * (Math.log2(b / 118) / 0.62) ** 2);
  const T = wins.map(a => rates.map(b => { const f = b / 60; return (hyp(mag(f, a, a + W)) + 0.9 * hyp(mag(2 * f, a, a + W)) + 0.5 * hyp(mag(4 * f, a, a + W)) + 0.25 * hyp(mag(f / 2, a, a + W))) * prior(b); }));
  const tot = rates.map((_, i) => T.reduce((s, r) => s + r[i], 0));
  let best = tot.indexOf(Math.max(...tot)), bpm = rates[best];
  // fine tempo over the whole song, and is one fixed tempo enough?
  const score = f => hyp(mag(f, 0, F)) + hyp(mag(2 * f, 0, F)) + hyp(mag(4 * f, 0, F));
  const f0 = bpm / 60, st = 1 / (dur * 10); let fb = f0, sb = 0;
  for (let f = f0 * 0.975; f < f0 * 1.025; f += st) { const s = score(f); if (s > sb) { sb = s; fb = f; } }
  let winSum = 0; for (let a = 0; a + W <= F; a += W) { let top = 0; for (let f = f0 * 0.9; f <= f0 * 1.1; f *= 1.004) top = Math.max(top, hyp(mag(f, a, a + W)) + hyp(mag(2 * f, a, a + W)) + hyp(mag(4 * f, a, a + W))); winSum += top; }
  const coherence = F < 2 * W ? 1 : sb / (winSum || 1), steady = coherence > 0.6;
  let beats = [];
  if (steady) {
    for (let k = 0; k < 2; k++) { const d = st / (4 ** (k + 1)); let c = fb; for (let f = fb - 4 * d; f <= fb + 4 * d; f += d) { const s = score(f); if (s > sb) { sb = s; c = f; } } fb = c; }
    // electronic songs nearly always sit on a round BPM
    const r = Math.round(fb * 60); if (Math.abs(fb * 60 - r) < 0.035 && score(r / 60) > 0.985 * sb) fb = r / 60;
    bpm = fb * 60; const P = 60 / bpm, nb = 64, h = new Float64Array(nb);
    const lm = pct(low, 0.98) || 1, sm = pct(snare, 0.98) || 1, em = pct(e, 0.98) || 1;
    for (let i = 0; i < F; i++) { const ph = ((i / FPS + LAG) / P % 1 + 1) % 1 * nb, a = Math.floor(ph) % nb, v = e[i] / em + low[i] / lm + 0.7 * snare[i] / sm; h[a] += v * (1 - ph % 1); h[(a + 1) % nb] += v * (ph % 1); }
    let bi = 0, bv = -1; for (let i = 0; i < nb; i++) { const v = h[(i + nb - 1) % nb] + 2 * h[i] + h[(i + 1) % nb]; if (v > bv) { bv = v; bi = i; } }
    let num = 0, den = 0; for (let d = -3; d <= 3; d++) { const v = Math.max(0, h[(bi + d + nb) % nb] - bv / 16); num += d * v; den += v; }
    let t = (bi + (den ? num / den : 0)) / nb * P; t %= P; if (t < 0) t += P;
    for (; t < dur; t += P) beats.push(t);
  } else {
    // live playing: follow the tempo, then track beats through the hits
    const S = rates.length; let prev = T[0].slice(); const back = [];
    const nrm = T.map(r => { const x = Math.max(...r) || 1; return r.map(v => v / x); });
    prev = nrm[0].slice();
    for (let w = 1; w < nrm.length; w++) { const cur = [], bk = []; for (let i = 0; i < S; i++) { let bv = -1e9, bj = i; for (let j = Math.max(0, i - 12); j <= Math.min(S - 1, i + 12); j++) { const v = prev[j] - 0.05 * Math.abs(i - j); if (v > bv) { bv = v; bj = j; } } cur.push(bv + nrm[w][i]); bk.push(bj); } prev = cur; back.push(bk); }
    let i = prev.indexOf(Math.max(...prev)); const path = [i]; for (let w = back.length - 1; w >= 0; w--) path.unshift(i = back[w][i]);
    const perAt = fr => { const x = Math.max(0, Math.min(path.length - 1, (fr - W / 2) / (W >> 1))), a = Math.floor(x), b = Math.min(path.length - 1, a + 1); return FPS * 60 / (rates[path[a]] * (1 - x + a) + rates[path[b]] * (x - a)); };
    const sd = pct(e, 0.95) || 1, D = new Float64Array(F), bk = new Int32Array(F).fill(-1);
    for (let f = 0; f < F; f++) { const p = perAt(f); let bv = 0, bj = -1; for (let j = Math.max(0, Math.round(f - 1.7 * p)); j <= f - 0.6 * p; j++) { const v = D[j] - 90 * Math.log((f - j) / p) ** 2; if (v > bv) { bv = v; bj = j; } } D[f] = Math.min(3, e[f] / sd) + bv; bk[f] = bj; }
    let f = F - 1; for (let j = Math.max(0, F - Math.round(perAt(F))); j < F; j++) if (D[j] > D[f]) f = j;
    const raw = []; while (f >= 0) { raw.unshift(f / FPS + LAG); f = bk[f]; }
    beats = raw.map((_, i) => { let n = 0, sx = 0, sy = 0, xx = 0, xy = 0; for (let j = Math.max(0, i - 3); j <= Math.min(raw.length - 1, i + 3); j++) { const x = j - i, w = 1 - Math.abs(x) / 4.5; n += w; sx += w * x; sy += w * raw[j]; xx += w * x * x; xy += w * x * raw[j]; } const d = n * xx - sx * sx; return d ? (sy * xx - sx * xy) / d : raw[i]; });
    bpm = 60 * (beats.length - 1) / (beats[beats.length - 1] - beats[0]);
    while (beats.length > 1 && beats[0] > beats[1] - beats[0]) beats.unshift(2 * beats[0] - beats[1]);
    while (beats[beats.length - 1] < dur) beats.push(2 * beats[beats.length - 1] - beats[beats.length - 2]);
  }
  // which beat is "one": kicks on 1 and 3, snares on 2 and 4, chords change on 1
  const at = (a, t) => { const i = Math.round((t - LAG) * FPS); let v = 0; for (let j = i - 2; j <= i + 2; j++) if (a[j] > v) v = a[j]; return v; };
  const lm = pct(low, 0.98) || 1, sm = pct(snare, 0.98) || 1, cm = pct(chromaChange, 0.95) || 1;
  const pickOne = (beats, bpm, halved) => { const sc = [0, 0, 0, 0];
  beats.forEach((t, i) => { const k = Math.min(1.5, at(low, t) / lm), s = Math.min(1.5, at(snare, t) / sm), c = Math.min(1.5, at(chromaChange, t + 0.05) / cm);
    sc[i % 4] += k + 1.6 * c; sc[(i + 2) % 4] += 0.4 * k; sc[(i + 1) % 4] += 0.5 * s; sc[(i + 3) % 4] += 0.5 * s; });
  const down = sc.indexOf(Math.max(...sc));
  // a fast tempo with one snare per four beats is really half that speed
  if (bpm >= 150 && !halved) { const q = [0, 0, 0, 0]; beats.forEach((t, i) => q[i % 4] += Math.min(1.5, at(snare, t) / sm) ** 3); const c = q.indexOf(Math.max(...q)); if (q[(c + 2) % 4] < 0.55 * q[c]) return pickOne(beats.filter((_, i) => i % 2 === c % 2), bpm / 2, true); }
  return { beats, bpm, steady, down };
  };
  return pickOne(beats, bpm, false);
}

function findMelody(S, voiceFlux) {
  const { mid, all, F, B, N } = S, P0 = 45, NP = 84, hz = i => 440 * 2 ** ((P0 + i / 2 - 69) / 12);
  const H = 7, idx = [], wt = [];
  for (let p = 0; p < NP; p++) for (let h = 1; h <= H; h++) { idx.push(hz(p) * h * N / SR); wt.push(0.82 ** (h - 1)); }
  const sal = new Float32Array(F * NP), row = new Float32Array(B), top = Math.min(B - 2, Math.round(5000 * N / SR)), lo = Math.round(90 * N / SR);
  for (let f = 0; f < F; f++) {
    for (let k = lo; k < top; k++) row[k] = Math.sqrt(mid[f * B + k] + 0.15 * all[f * B + k]);
    // subtract the local floor so broadband drums don't look like pitch
    let run = 0; const w = 12; for (let k = lo; k < lo + 2 * w; k++) run += row[k];
    const flat = new Float32Array(B); for (let k = lo + w; k < top - w; k++) { flat[k] = Math.max(0, row[k] - 1.15 * run / (2 * w)); run += row[k + w] - row[k - w]; }
    for (let k = lo; k < lo + w; k++) flat[k] = Math.max(0, row[k] - 1.15 * run / (2 * w)) * 0.7;
    for (let p = 0; p < NP; p++) { let s = 0; for (let h = 0; h < H; h++) { const x = idx[p * H + h]; if (x >= top - 1) break; const k = Math.floor(x), r = x - k; s += wt[p * H + h] * Math.max(flat[k] * (1 - r) + flat[k + 1] * r, 0.8 * Math.max(flat[k], flat[k + 1])); }
      sal[f * NP + p] = s * (1 - 0.12 * Math.max(0, (24 - p) / 24)); }
  }
  let prev = new Float64Array(NP), cur = new Float64Array(NP); const bk = new Uint8Array(F * NP), unit = pct(sal.filter((_, i) => i % 97 === 0), 0.97) || 1;
  for (let f = 0; f < F; f++) {
    let gb = 0; for (let p = 1; p < NP; p++) if (prev[p] > prev[gb]) gb = p;
    for (let p = 0; p < NP; p++) { let bv = prev[gb] - 0.75, bj = gb; for (let j = Math.max(0, p - 4); j <= Math.min(NP - 1, p + 4); j++) { const v = prev[j] - 0.13 * Math.abs(p - j); if (v > bv) { bv = v; bj = j; } } cur[p] = bv + sal[f * NP + p] / unit; bk[f * NP + p] = bj; }
    [prev, cur] = [cur, prev];
  }
  let p = prev.indexOf(Math.max(...prev)); const path = new Float32Array(F), str = new Float32Array(F);
  for (let f = F - 1; f >= 0; f--) { path[f] = P0 + p / 2; str[f] = sal[f * NP + p]; p = bk[f * NP + p]; }
  const sm = smoothMean(str, 2), loud = pct(sm, 0.9), wide = smoothMean(sm, Math.round(FPS * 4)), on = f => sm[f] > Math.max(0.22 * loud, 0.5 * wide[f]);
  // cut into notes: voice starts, pitch moves and stays there, or the same pitch is struck again
  const hits = peaks(voiceFlux, 1.5, 0.35), hitAt = new Float32Array(F); hits.forEach(h => { const i = Math.round((h.t - LAG) * FPS); if (i >= 0 && i < F) hitAt[i] = h.s; });
  // struck again: the note itself fades and comes back, not just a drum on top of it
  const struck = f => { let lo = 1e9, hi = 0, before = 0; for (let j = Math.max(0, f - 5); j <= f + 1 && j < F; j++) lo = Math.min(lo, str[j]); for (let j = f + 1; j <= f + 6 && j < F; j++) hi = Math.max(hi, str[j]); for (let j = Math.max(0, f - 11); j < f - 3; j++) before = Math.max(before, str[j]); return lo < 0.62 * hi && lo < 0.62 * before; };
  const notes = []; let a = -1, acc = [];
  const close = z => { if (a >= 0 && z - a >= 6) { const q = acc.slice().sort((x, y) => x - y), s = sm.subarray(a, z).reduce((x, y) => x + y, 0) / (z - a) / loud; notes.push({ a, z, p: q[q.length >> 1], s }); } a = -1; acc = []; };
  for (let f = 0; f < F; f++) {
    if (!on(f)) { let gap = true; for (let j = 1; j < 5 && f + j < F; j++) if (on(f + j)) { gap = false; break; } if (gap) close(f); continue; }
    if (a < 0) { a = f; acc = [path[f]]; continue; }
    const q = acc.slice(-24).sort((x, y) => x - y)[Math.min(acc.length, 24) >> 1];
    if (Math.abs(path[f] - q) >= 1) { let stay = 0; for (let j = 0; j < 6 && f + j < F; j++) if (Math.abs(path[f + j] - q) >= 1) stay++; if (stay >= 6 || f + 6 >= F) { close(f); a = f; acc = [path[f]]; continue; } }
    if (hitAt[f] > 0.4 && f - a > 8 && struck(f)) { close(f); a = f; acc = [path[f]]; continue; }
    acc.push(path[f]);
  }
  close(F - 1);
  // the wobble at the front of a note (a slide up, a pick scrape) is part of that note
  const near = f => { for (let j = Math.max(0, f - 3); j <= f + 3 && j < F; j++) if (hitAt[j] > 0.3) return true; return false; };
  for (let i = notes.length - 2; i >= 0; i--) { const n = notes[i], x = notes[i + 1]; if (n.z - n.a <= 11 && x.a - n.z <= 3 && x.z - x.a > n.z - n.a && !near(x.a)) { x.a = n.a; notes.splice(i, 1); } }
  // a note belongs where its attack starts, not where the slide lands
  return notes.map(n => { const t = n.a / FPS; let b = null; for (const h of hits) { if (h.t < t - 0.13) continue; if (h.t > t + 0.07) break; if (!b || h.s > b.s) b = h; } return { t: b ? b.t : t + LAG / 2, e: n.z / FPS, p: n.p, s: Math.min(1.5, n.s * (b ? 1 + 0.4 * Math.min(1, b.s) : 0.8)) }; })
    .reduce((o, n) => { const l = o[o.length - 1]; if (n.e - n.t <= 0.05) return o; if (l && n.t - l.t <= 0.045) { if (n.e - n.t > l.e - l.t) o[o.length - 1] = { ...n, t: l.t }; } else o.push(n); return o; }, []);
}

function analyze(L, R, progress = () => {}) {
  const dur = L.length / SR;
  progress(0.02, 'Listening');
  const A = stft(L, R, 1024, p => progress(0.02 + 0.13 * p, 'Listening')), { F, B } = A;
  const env = new Float32Array(F), kick = new Float32Array(F), snare = new Float32Array(F), hat = new Float32Array(F);
  const lg = new Float32Array(F * B); { const g = 200 / (pct(A.all.filter((_, i) => i % 211 === 0), 0.99) || 1); for (let i = 0; i < lg.length; i++) lg[i] = Math.log1p(g * A.all[i]); }
  let perc = new Float32Array(F * B);
  for (let f = 0; f < F; f++) {
    for (let k = 0; k < B; k++) {
      const v = A.all[f * B + k]; if (v < 1e-7) continue;
      const h = median(i => { const j = f + (i - 6) * 1; return j < 0 || j >= F ? 0 : A.all[j * B + k]; }, 13);
      const p = median(i => { const j = k + i - 6; return j < 0 || j >= B ? 0 : A.all[f * B + j]; }, 13);
      perc[f * B + k] = lg[f * B + k] * p * p / (p * p + h * h + 1e-12);
    }
    if (f % 1500 === 0) progress(0.15 + 0.4 * f / F, 'Finding the drums');
  }
  for (let f = 2; f < F; f++) {
    let e = 0, a = 0, b = 0, c = 0;
    for (let k = 1; k < B; k++) {
      const o = f * B + k, d = Math.max(0, lg[o] - Math.max(lg[o - 2 * B], k > 1 ? lg[o - 2 * B - 1] : 0, k < B - 1 ? lg[o - 2 * B + 1] : 0)); e += d / Math.sqrt(k);
      if (k <= 6) a += Math.max(0, lg[o] - lg[o - 2 * B]);
      else { const q = Math.max(0, perc[o] - perc[o - 2 * B]); if (k >= 60 && k < 230) b += q; else if (k >= 320) c += q; }
    }
    env[f] = e; kick[f] = a; snare[f] = b; hat[f] = c;
  }
  perc = null; progress(0.56, 'Finding the melody');
  const M = stft(L, R, 2048, p => progress(0.56 + 0.16 * p, 'Finding the melody'), 480);
  const vf = new Float32Array(F), chroma = new Float32Array(F * 12), cc = new Float32Array(F);
  { const k0 = 14, k1 = 190, B2 = B; for (let f = 2; f < F; f++) { let s = 0; for (let k = k0; k < k1; k++) { const g = 200 * 3; s += Math.max(0, Math.log1p(g * A.mid[f * B2 + k]) - Math.log1p(g * Math.max(A.mid[(f - 2) * B2 + k], A.mid[(f - 2) * B2 + k - 1], A.mid[(f - 2) * B2 + k + 1]))); } vf[f] = s; } }
  { const map = []; for (let k = 6; k < 200; k++) map.push([k, ((Math.round(12 * Math.log2(k * SR / 2048 / 440)) + 69) % 12 + 12) % 12]);
    for (let f = 0; f < F; f++) for (const [k, c] of map) chroma[f * 12 + c] += M.all[f * M.B + k];
    const w = Math.round(FPS * 0.35), cum = new Float64Array((F + 1) * 12); for (let f = 0; f < F; f++) for (let c = 0; c < 12; c++) cum[(f + 1) * 12 + c] = cum[f * 12 + c] + chroma[f * 12 + c];
    for (let f = w; f < F - w; f++) { let xy = 0, xx = 0, yy = 0; for (let c = 0; c < 12; c++) { const x = cum[f * 12 + c] - cum[(f - w) * 12 + c], y = cum[(f + w) * 12 + c] - cum[f * 12 + c]; xy += x * y; xx += x * x; yy += y * y; } cc[f] = xx && yy ? 1 - xy / Math.sqrt(xx * yy) : 0; } }
  const melody = findMelody(M, vf);
  let guitar = []; if (typeof findGuitar === 'function') try { progress(0.76, 'Finding the guitar'); guitar = findGuitar(A, M, p => progress(0.76 + 0.12 * p, 'Finding the guitar')); } catch (x) { console.warn('guitar', x); }
  progress(0.88, 'Finding the beat');
  const beat = findBeats(env, kick, snare, cc, dur);
  // coarse picture of the sound twice a second, to spot where sections change
  const step = Math.round(FPS / 2), feats = [];
  for (let f = 0; f + step <= F; f += step) { const v = new Array(18).fill(0); for (let j = f; j < f + step; j++) { for (let c = 0; c < 12; c++) v[c] += chroma[j * 12 + c]; for (let b = 0; b < 6; b++) { const a = [1, 6, 20, 60, 160, 320][b], z = [6, 20, 60, 160, 320, 512][b]; let s = 0; for (let k = a; k < z; k += 3) s += lg[j * B + k]; v[12 + b] += s / (z - a); } } const n = Math.hypot(...v.slice(0, 12)) || 1; for (let c = 0; c < 12; c++) v[c] /= n; for (let b = 12; b < 18; b++) v[b] /= step; feats.push(v); }
  progress(1, 'Done');
  return { dur, ...beat, melody, guitar, kick: peaks(kick, 1.7, 0.3), snare: peaks(snare, 1.8, 0.35), hat: peaks(hat, 1.6, 0.35), hits: peaks(env, 1.5, 0.3), feats, featRate: FPS / step };
}
if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) { try { importScripts('guitar.js?v=14'); } catch (x) { console.warn('guitar', x); }
self.onmessage = e => {
  try { self.postMessage({ done: analyze(e.data.L, e.data.R, (p, m) => self.postMessage({ p, m })) }); } catch (x) { self.postMessage({ error: String(x && x.message || x) }); }
};
}

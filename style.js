// Learns how a player charts (which frets follow which, when they hold, what they choose to play)
// from one of their charts, and applies it to other notes or to a whole song.
const clamp = (x, a, b) => Math.max(a, Math.min(b, x)), mainFret = fs => fs.length ? Math.min(...fs) : 0;

// What the song is doing: sung/lead notes with length in beats and `peak` (0 low .. 1 the highest around that moment)
function songView(an, grid, res, lead) { // lead: whose tune the frets follow when both play, 'guitar' or the voice
  const M = new TempoMap(grid.tempo, res), T = s => M.tick(s + grid.pad), sung = [];
  for (const n of an.melody) { const l = sung[sung.length - 1], d = l ? Math.abs(n.p - l.q) : 9; if (l && d >= .5 && d <= 1 && n.t - l.e < .06) { l.e = n.e; l.q = n.p; l.p = Math.max(l.p, n.p); l.s = Math.max(l.s, n.s); } else sung.push({ t: n.t, e: n.e, p: n.p, q: n.p, s: n.s }); }
  let a = 0, z = 0; for (const n of sung) { while (sung[a].t < n.t - 16) a++; while (z < sung.length && sung[z].t < n.t + 16) z++; let w = 0, u = 0; for (let i = a; i < z; i++) { const d = Math.max(.05, sung[i].e - sung[i].t); w += d; u += d * (sung[i].p < n.p - .25 ? 1 : sung[i].p <= n.p + .25 ? .5 : 0); } n.peak = u / w; n.a = T(n.t); n.z = T(n.e); n.d = (n.z - n.a) / res; }
  const near = (list, s, w, k) => { let lo = 0, hi = list.length; while (lo < hi) { const c = lo + hi >> 1; if (list[c].t < s - w) lo = c + 1; else hi = c; } let b = null; for (; lo < list.length && list[lo].t <= s + w; lo++) if (list[lo].s >= (k || 0) && (!b || Math.abs(list[lo].t - s) < Math.abs(b.t - s))) b = list[lo]; return b; };
  const gtr = an.guitar || [];
  return { M, sung, lead, end: T(an.dur), at: t => { const s = M.sec(t) - grid.pad; return { m: near(sung, s, .1), g: near(gtr, s, .055, .5), k: near(an.kick, s, .05, .6), n: near(an.snare, s, .05, .65), h: near(an.hat, s, .04, .5), x: near(an.hits, s, .05) }; } };
}
const beatKind = (t, res) => t % res === 0 ? 0 : t % (res / 2) === 0 ? 1 : 2;
function describe(ticks, V, res) { // the situation around each note
  let last = null; return ticks.map((t, i) => { const a = V.at(t), g = i ? (t - ticks[i - 1]) / res : 4, h = i < ticks.length - 1 ? (ticks[i + 1] - t) / res : 4, p = V.lead === 'guitar' && a.g ? a.g.p : a.m ? a.m.p : a.g ? a.g.p : null; if (g > 4) last = null; const iv = p != null && last != null ? clamp(p - last, -12, 12) : null; if (p != null) last = p;
    return { g: Math.log2(clamp(g, .1, 4)), h: Math.log2(clamp(h, .1, 4)), iv, pk: a.m ? a.m.peak : null, b: beatKind(t, res), snd: (a.m ? 1 : 0) + (a.k ? 2 : 0) + (a.n ? 4 : 0) + (a.g ? 8 : 0) }; });
}
const slotX = (t, V, res) => { const a = V.at(t), b = beatKind(t, res); return [1, a.m ? 1 : 0, a.m ? Math.min(1.5, a.m.s) : 0, a.m ? a.m.peak : 0, a.k ? 1 : 0, a.n ? 1 : 0, a.h ? 1 : 0, a.x ? Math.min(1.5, a.x.s) : 0, b === 0 ? 1 : 0, b === 1 ? 1 : 0, t % (4 * res) === 0 ? 1 : 0, a.m && (a.k || a.n) ? 1 : 0, a.g ? 1 : 0, a.g ? Math.min(1.3, a.g.s) : 0, a.g && (a.k || a.n) ? 1 : 0]; }, SLOTS = 15;
const dot = (w, x) => { let s = 0; for (let i = 0; i < w.length; i++) s += w[i] * x[i]; return s; };

function learnStyle(notes, an, grid, res) {
  const G = groupsOf(notes), V = songView(an, grid, res);
  { // does this chart play more of the guitar's notes, or more of the sung ones?
    const T = G.map(g => V.M.sec(g.t) - grid.pad), lo = T[0], hi = T[T.length - 1], got = l => { let a = 0, n = 0, i = 0; for (const h of l) { if (h.t < lo - .1 || h.t > hi + .1) continue; n++; while (i < T.length - 1 && T[i] < h.t - .06) i++; if (Math.abs(T[i] - h.t) < .06) a++; } return n > 8 ? a / n : 0; };
    if (got((an.guitar || []).filter(h => h.s >= .7)) > got(an.melody)) V.lead = 'guitar';
  }
  const D = describe(G.map(g => g.t), V, res), len = g => Math.max(...g.n.map(n => n.l));
  const seq = G.map((g, i) => ({ ...D[i], held: len(g) ? 1 : 0, fs: g.n.map(n => n.f) }));
  // holds: what he did at each sung note he played
  const at = new Map(G.map(g => [g.t, g])), ticks = G.map(g => g.t), find = t => { let b = null; let lo = 0, hi = ticks.length; while (lo < hi) { const c = lo + hi >> 1; if (ticks[c] < t - res / 4) lo = c + 1; else hi = c; } for (; lo < ticks.length && ticks[lo] <= t + res / 4; lo++) if (b == null || Math.abs(ticks[lo] - t) < Math.abs(b - t)) b = ticks[lo]; return b == null ? null : at.get(b); };
  const holds = []; for (const m of V.sung) { const g = find(m.a); if (!g) continue; const l = len(g); holds.push({ d: m.d, pk: m.peak, held: l ? 1 : 0, r: l ? clamp(l / Math.max(res / 8, m.z - m.a), .3, 3) : 0 }); }
  let withInner = 0, held = 0; G.forEach((g, i) => { const l = len(g); if (!l) return; held++; if (G[i + 1] && G[i + 1].t < g.t + l - res / 16) withInner++; });
  // choice of notes: which moments he plays, from the first note to the last
  const lo = Math.floor(G[0].t / (res / 4)) * res / 4, hi = G[G.length - 1].t, X = [], Y = []; const inHold = []; let hz = 0; for (const g of G) { if (len(g)) inHold.push([g.t, g.t + len(g)]); }
  for (let t = lo; t <= hi; t += res / 4) { if (inHold.some(([a, b]) => t > a && t < b) && !at.has(t)) continue; X.push(slotX(t, V, res)); Y.push(at.has(t) ? 1 : 0); }
  const w = new Array(SLOTS).fill(0); for (let it = 0; it < 500; it++) { const gr = new Array(SLOTS).fill(0); for (let i = 0; i < X.length; i++) { const e = 1 / (1 + Math.exp(-dot(w, X[i]))) - Y[i]; for (let j = 0; j < SLOTS; j++) gr[j] += e * X[i][j]; } for (let j = 0; j < SLOTS; j++) w[j] -= 1.2 * (gr[j] / X.length + (j ? .001 * w[j] : 0)); }
  const score = X.map(x => dot(w, x)).sort((a, b) => b - a), count = Y.reduce((a, b) => a + b, 0), thr = score[Math.min(score.length - 1, Math.max(0, count - 1))];
  return { fill: count / (X.length || 1), rate: G.length / Math.max(1, V.M.sec(hi) - V.M.sec(lo)), lead: V.lead, seq, holds, held, inner: held ? withInner / held : 0, w, thr, count: G.length };
}

// Would he hold this? Asks the most similar sung notes in his chart.
function holdLike(style, d, pk) {
  const near = style.holds.map(h => ({ h, x: Math.abs(Math.log2(clamp(d, .1, 8) / clamp(h.d, .1, 8))) + 1.6 * Math.abs(pk - h.pk) })).sort((a, b) => a.x - b.x).slice(0, 9);
  let p = 1.2 * (d < .6 ? .04 : pk > .7 ? .6 : .3), n = 1.2; const rs = []; for (const { h, x } of near) { const w = Math.exp(-2 * x); p += w * h.held; n += w; if (h.held) rs.push(h.r); }
  rs.sort((a, b) => a - b); return { p: p / n, r: rs.length ? rs[rs.length >> 1] : 1 };
}

// Lines his playing up with the new notes: long runs copied from his chart, joined only where the frets flow.
function fretsLike(style, D) {
  const A = style.seq, N = A.length, cost = (x, y) => { let c = .9 * Math.min(2, Math.abs(x.g - y.g)) + .4 * Math.min(2, Math.abs(x.h - y.h)) + (x.b === y.b ? 0 : .25) + (x.held === y.held ? 0 : 1.1) + .2 * ((x.snd ^ y.snd) & 1) + .25 * ((x.snd ^ y.snd) >> 1 & 1) + .25 * ((x.snd ^ y.snd) >> 2 & 1) + .3 * ((x.snd ^ y.snd) >> 3 & 1);
    if (x.iv != null && y.iv != null) c += (Math.sign(Math.round(x.iv)) !== Math.sign(Math.round(y.iv)) ? 1.3 : 0) + .07 * Math.abs(x.iv - y.iv); else if ((x.iv == null) !== (y.iv == null)) c += .5; if (x.pk != null && y.pk != null) c += .9 * Math.abs(x.pk - y.pk); return c; };
  const F = A.map(a => Math.min(5, mainFret(a.fs) === 7 ? 5 : mainFret(a.fs))); let prev = new Float64Array(N), cur = new Float64Array(N); const back = [];
  D.forEach((x, i) => { const bk = new Int32Array(N), best = new Array(6).fill(-1); for (let j = 0; j < N; j++) if (best[F[j]] < 0 || prev[j] < prev[best[F[j]]]) best[F[j]] = j;
    for (let j = 0; j < N; j++) { let v = j && i ? prev[j - 1] : 1e9, b = j - 1; if (!i) { v = 0; b = -1; } else for (let f = 0; f < 6; f++) { const q = best[f]; if (q < 0) continue; const step = F[j] - f; let c = 1.5; if (x.iv != null && x.g < 2 && f < 5 && F[j] < 5) { const up = Math.sign(Math.round(x.iv)); if (Math.sign(step) !== up && !(up > 0 && f === 4) && !(up < 0 && f === 0)) c += 1.1; } if (Math.abs(step) > 2) c += .4; if (prev[q] + c < v) { v = prev[q] + c; b = q; } } cur[j] = v + cost(x, A[j]); bk[j] = b; }
    back.push(bk); [prev, cur] = [cur, prev]; });
  let j = 0; for (let k = 1; k < N; k++) if (prev[k] < prev[j]) j = k; const out = []; let runs = 0; for (let i = D.length - 1; i >= 0; i--) { out.unshift([...A[j].fs]); const b = back[i][j]; if (b !== j - 1) runs++; j = b; } return out;
}

const GAPS = { Expert: .09, Hard: .15, Medium: .29, Easy: .5 };
// from: {Expert:{n}, ...} whose timing is kept. Returns new difficulties with his frets, chords and holds.
// fixed: keep every note exactly where it is and only choose frets, chords and holds.
function applyStyle(style, from, an, grid, res, fixed) {
  const tapsOver = style.inner > .15, V = songView(an, grid, res, style.lead), M = V.M, per = {}, all = new Map(), q = res / 4;
  for (const d of DIFFS) { const G = groupsOf(from[d].n); per[d] = new Set(G.map(g => g.t)); for (const g of G) all.set(g.t, Math.max(all.get(g.t) || 0, ...g.n.map(n => n.l))); }
  if (!all.size) return null; const active = DIFFS.filter(d => per[d].size), ticks = [...all.keys()].sort((a, b) => a - b), first = ticks[0], last = ticks[ticks.length - 1];
  // the sung notes he would hold, strongest first
  const want = []; for (const m of V.sung) { if (m.a < first - res * 2 || m.a > last + res * 4 || m.d < .4) continue; const h = holdLike(style, m.d, m.peak); if (h.p > .5) want.push({ m, h }); }
  want.sort((a, b) => a.m.a - b.m.a); let added = 0; const hold = new Map(); for (const [t, l] of all) if (l) hold.set(t, l);
  want.forEach(({ m, h }, i) => { let t = null; for (const k of all.keys()) if (Math.abs(k - m.a) <= q && (t == null || Math.abs(k - m.a) < Math.abs(t - m.a))) t = k;
    if (t == null && fixed) return;
    if (t == null) { t = Math.max(0, Math.round(m.a / q) * q); if ([...hold].some(([a, l]) => t > a && t < a + l + q)) return; all.set(t, 0); for (const d of active) per[d].add(t); added++; }
    const nx = want[i + 1] ? want[i + 1].m.a : Infinity, z = Math.min(t + 8 * res, m.a + (m.z - m.a) * h.r, nx - q), l = Math.round((z - t) / q) * q; if (l >= res / 2 && l > (hold.get(t) || 0)) hold.set(t, l); });
  { let pz = -1, pt = null; for (const [t, l] of [...hold].sort((a, b) => a[0] - b[0])) { if (pt != null && t < pz + res / 8) { const cut = t - pt - q; if (cut >= res / 2) hold.set(pt, cut); else hold.delete(pt); } pt = t; pz = t + l; } }
  if (fixed) { const l = ticks; l.forEach((t, i) => { const h = hold.get(t); if (!h || tapsOver) return; if (l[i + 1]) { const m = l[i + 1] - t - res / 8 | 0; if (h > m) m >= res / 2 ? hold.set(t, m) : hold.delete(t); } }); }
  const spans = [...hold].sort((a, b) => a[0] - b[0]), inside = t => { let a = 0, z = spans.length; while (a < z) { const c = a + z >> 1; if (spans[c][0] < t) a = c + 1; else z = c; } const s = spans[a - 1]; return s && t < s[0] + s[1] + res / 8 ? s : null; };
  const tapOver = style.inner > .15, drop = t => { if (fixed) return false; const s = inside(t); return s && !(tapOver && t - s[0] >= res / 2 && s[0] + s[1] - t >= res / 4); };
  const run = [...all.keys()].sort((a, b) => a - b).filter(t => !drop(t)), D = describe(run, V, res).map((x, i) => ({ ...x, held: hold.has(run[i]) ? 1 : 0 })), fs = fretsLike(style, D), F = new Map(run.map((t, i) => [t, fs[i]]));
  if (tapOver) for (const t of run) { const s = inside(t); if (!s) continue; const h = new Set(F.get(s[0])); let f = F.get(t).filter(x => !h.has(x)); if (!f.length || h.has(7) || f.includes(7)) f = [[0, 1, 2, 3, 4].filter(x => !h.has(x)).sort((a, b) => Math.abs(a - mainFret([...h])) - Math.abs(b - mainFret([...h])))[0]]; F.set(t, f.slice(0, 1)); }
  const out = {}; for (const d of DIFFS) {
    const ts = [...per[d]].filter(t => F.has(t) && (fixed || d === 'Expert' || d === 'Hard' || !inside(t))).sort((a, b) => a - b), keep = [];
    for (const t of ts) { const p = keep[keep.length - 1]; if (p != null && M.sec(t) - M.sec(p) < GAPS[d] - .012) { const extra = k => !from[d].n.some(n => n.t === k); if (!extra(p) && !extra(t)) keep.push(t); else if (hold.has(t) && !hold.has(p)) keep[keep.length - 1] = t; } else keep.push(t); }
    const n = []; keep.forEach((t, i) => { let f = F.get(t).slice(0, d === 'Easy' ? 1 : d === 'Medium' ? 2 : 5); f = [...new Set(f.map(x => compress(x, d)))]; let l = hold.get(t) || 0; if (l && !tapOver && keep[i + 1]) l = Math.max(0, Math.min(l, keep[i + 1] - t - res / 8)); for (const x of f) n.push({ t, f: x, l }); });
    const tn = tidy(n); out[d] = { n: tn, sp: starPower(tn, res), m: [] };
  }
  return { d: out, holds: hold.size, added, kept: run.length };
}

// A whole song from nothing: first the moments he would play, then his frets and holds on top.
function chartLike(style, an, grid, res) {
  const V = songView(an, grid, res, style.lead), S = t => V.M.sec(t), q = res / 4, c = [], start = Math.ceil(V.M.tick(grid.pad) / q) * q;
  for (let t = start; t < V.end; t += q) { const s = dot(style.w, slotX(t, V, res)); if (s >= style.thr - (style.rate ? 1.5 : 0)) c.push({ t, s }); }
  if (style.rate) { const N = (V.end - start) / q, most = Math.round(Math.sqrt(style.fill * N * style.rate * (S(V.end) - S(start)))); c.sort((a, b) => b.s - a.s); c.length = Math.min(c.length, most); c.sort((a, b) => a.t - b.t); } // as busy as the saved chart, also at another tempo
  const keep = []; for (const k of [...c].sort((a, b) => b.s - a.s || a.t - b.t)) { let a = 0, z = keep.length; const s = S(k.t); while (a < z) { const m = a + z >> 1; if (keep[m] < k.t) a = m + 1; else z = m; } if ((a && s - S(keep[a - 1]) < .085) || (a < keep.length && S(keep[a]) - s < .085)) continue; keep.splice(a, 0, k.t); }
  if (keep.length < 4) return null; const X = { n: keep.map(t => ({ t, f: 0, l: 0 })), sp: [] }; const r = applyStyle(style, { Expert: X, Hard: { n: [] }, Medium: { n: [] }, Easy: { n: [] } }, an, grid, res);
  const e = easier(r.d.Expert, V.M, res); for (const k in e) r.d[k] = { ...e[k], m: [] }; return r;
}
if (typeof module !== 'undefined') module.exports = { learnStyle, applyStyle, chartLike };

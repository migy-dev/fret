// Turns what dsp.js heard into notes, and reads/writes Clone Hero's .chart format.
const DIFFS = ['Expert', 'Hard', 'Medium', 'Easy'];

class TempoMap {
  constructor(tempo, res) { this.res = res; let s = 0; this.m = tempo.map((x, i) => { if (i) { const p = tempo[i - 1]; s += (x.t - p.t) / res * 60 / p.b; } return { t: x.t, b: x.b, s }; }); }
  seg(k, v) { const m = this.m; let a = 0, z = m.length - 1; while (a < z) { const c = a + z + 1 >> 1; if (m[c][k] <= v) a = c; else z = c - 1; } return m[a]; }
  sec(t) { const m = this.seg('t', t); return m.s + (t - m.t) / this.res * 60 / m.b; }
  tick(s) { const m = this.seg('s', s); return m.t + (s - m.s) * m.b / 60 * this.res; }
  bpm(t) { return this.seg('t', t).b; }
}
const r3 = x => Math.round(x * 1000) / 1000;

// Beat grid: tick 0 is `pad` seconds before the audio, so the first "one" lands exactly on a bar line.
function buildGrid(an, res) {
  let b = an.beats.slice(an.down); if (b.length < 8) { const p = 60 / (an.bpm || 120); b = Array.from({ length: Math.max(8, Math.ceil(an.dur / p)) }, (_, i) => i * p); }
  const q0 = an.steady ? 60 / an.bpm : (b[4] - b[0]) / 4, bar = q0 * 4, k = Math.max(1, Math.ceil(Math.max(2, b[0]) / bar)), pad = k * bar - b[0];
  if (an.steady) return { pad: k * 240 / r3(an.bpm) - b[0], tempo: [{ t: 0, b: r3(an.bpm) }] };
  const tempo = [{ t: 0, b: r3(60 / q0) }]; let s = k * 4 * 60 / tempo[0].b; const p2 = s - b[0];
  for (let i = 0; i + 2 < b.length; i += 2) { const bpm = r3(120 / Math.max(0.2, b[i + 2] + p2 - s)); tempo.push({ t: (k * 4 + i) * res, b: bpm }); s += 120 / bpm; }
  return { pad: p2, tempo };
}

const groupsOf = notes => { const g = []; for (const n of notes) { const l = g[g.length - 1]; if (l && l.t === n.t) l.n.push(n); else g.push({ t: n.t, n: [n] }); } return g; };
const sortNotes = a => a.sort((x, y) => x.t - y.t || x.f - y.f);

// Gives a phrase its frets from its pitches (each note needs p; sets f).
function fretByPitch(ph) {
    const u = [...new Set(ph.map(n => Math.round(n.p)))].sort((a, b) => a - b);
    if (u.length <= 5) { const o = u.length >= 4 ? 0 : u.length === 3 ? 1 : u.length === 2 ? 1 : Math.round((ph[0].p - 45) / 9); ph.forEach(n => n.f = Math.max(0, Math.min(4, u.indexOf(Math.round(n.p)) + o))); }
    else { const lo = u[Math.floor(u.length * 0.1)], hi = u[Math.floor(u.length * 0.9)]; let pf = -1, pp = 0; ph.forEach(n => { let f = Math.round((n.p - lo) / (hi - lo) * 4); f = Math.max(0, Math.min(4, f)); const d = Math.round(n.p) - pp; if (pf >= 0 && f === pf && d) f = Math.max(0, Math.min(4, f + Math.sign(d))); if (pf >= 0 && !d) f = pf; pf = n.f = f; pp = Math.round(n.p); }); }
}

// Which instruments to listen to: { melody, guitar, drums }, or one of 'both' (everything), 'melody', 'guitar', 'drums'.
const whoPlays = f => typeof f === 'object' && f ? f : { melody: f === 'both' || f === 'melody', guitar: f === 'both' || f === 'guitar', drums: f === 'both' || f === 'drums' };
// opts: follow (see above), density 0..1, holds 0..2, taps bool
function autoChart(an, grid, res, opts) {
  const M = new TempoMap(grid.tempo, res), pad = grid.pad, T = t => M.tick(t + pad), S = t => M.sec(t);
  const q16 = res / 4, end = T(an.dur);
  // does each bar swing in threes or in sixteenths?
  const bars = new Map();
  for (const h of [...an.hits, ...an.melody]) { const t = T(h.t), b = Math.floor(t / (4 * res)), x = t % res / res, e = n => Math.abs(x * n - Math.round(x * n)) / n; const o = bars.get(b) || [0, 0, 0]; o[0] += e(4) * h.s; o[1] += e(3) * h.s; o[2]++; bars.set(b, o); }
  const step = t => { const o = bars.get(Math.floor(t / (4 * res))); return o && o[2] >= 5 && o[1] < 0.45 * o[0] ? res / 3 : q16; };
  const Q = t => { const s = step(t); return Math.max(0, Math.round(t / s) * s); };
  const put = (list, len) => { const m = new Map(); for (const h of list) { const t = Q(T(h.t)); if (t >= end) continue; const o = m.get(t); if (!o || h.s > o.s) m.set(t, { ...h, t, e: len ? T(h.e) : 0 }); } return m; };
  const who = whoPlays(opts.follow), solo = who.drums && !who.melody && !who.guitar, gtr = who.guitar ? put((an.guitar || []).filter(h => h.s >= .6), true) : new Map(), mel = put(an.melody, true), kick = put(an.kick), snare = put(an.snare), hat = put(an.hat);
  const minGap = 0.24 - 0.15 * opts.density, floor = 0.75 - 0.6 * opts.density;
  const thin = list => { const keep = []; for (const n of [...list].sort((a, b) => b.w - a.w)) if (!keep.some(k => Math.abs(S(k.t) - S(n.t)) < minGap - 0.012)) keep.push(n); return keep.sort((a, b) => a.t - b.t); };
  const metric = t => t % (4 * res) === 0 ? 0.35 : t % res === 0 ? 0.25 : t % (res / 2) === 0 ? 0.12 : 0;

  // The guitar is the backbone: its strikes come first, singing fills in where it leads or holds a long note.
  const holdMin = [1.6, 0.7, 0.45][opts.holds] * res, cand = new Map();
  if (who.melody) for (const n of mel.values()) { const long = n.e - n.t >= res; if (n.s + metric(n.t) > floor * (gtr.size ? 1.35 : 0.75) || long) cand.set(n.t, { ...n, w: who.guitar && gtr.size ? n.s * 0.75 + metric(n.t) + (long ? 0.3 : 0) : n.s + metric(n.t) }); }
  for (const n of gtr.values()) { const w = n.s * 1.15 + metric(n.t), v = cand.get(n.t); if (n.s + 0.5 * metric(n.t) <= floor * 0.9 && !v) continue; cand.set(n.t, v ? { ...n, w: w + 0.3, e: v.e - v.t >= res ? v.e : n.e, sung: v.e - v.t >= res, g: 1 } : { ...n, w, g: 1 }); }
  if (who.melody && gtr.size) for (const v of [...cand.values()].sort((a, b) => a.t - b.t)) { // a long sung note is held, unless the guitar is busy underneath it
    if (cand.get(v.t) !== v || v.g && !v.sung || v.e - v.t < [2, 1.25, 0.75][opts.holds] * res || S(v.e) - S(v.t) < [1.3, 0.65, 0.45][opts.holds]) continue; const under = [...gtr.values()].filter(g => g.t > v.t + q16 && g.t < v.e - q16 && g.s >= 0.7); if (under.length <= (v.e - v.t) / res * [1.2, 2.3, 3.6][opts.holds]) { for (const t of [...cand.keys()]) if (t > v.t && t < v.e - q16 && (cand.get(t).g || cand.get(t).e - cand.get(t).t < res)) cand.delete(t); v.w += 1.5; v.keep = under; }
  }
  let lead = thin([...cand.values()]);
  lead.forEach((n, i) => { const nx = lead[i + 1] ? lead[i + 1].t : Infinity, z = Math.min(Math.round(n.e / q16) * q16, nx - q16); n.l = z - n.t >= holdMin ? z - n.t : 0; });

  // melody to frets: up in pitch goes right; a phrase that repeats gets the same shape every time
  const phrases = []; lead.forEach((n, i) => { const p = lead[i - 1], last = phrases[phrases.length - 1]; if (!p || n.t - Math.max(p.t + p.l, p.t) > res * 1.1 || last.length >= 24) phrases.push([n]); else last.push(n); });
  phrases.forEach(p => { for (const l of [p.filter(n => n.g), p.filter(n => !n.g)]) if (l.length) fretByPitch(l); });
  const strums = lead.filter(n => n.g && n.n >= 3).map(n => n.w).sort((a, b) => b - a), strum = strums[Math.floor(strums.length * 0.3)] ?? 9;
  const out = []; let taps = [];
  const strong = lead.map(n => n.w).sort((a, b) => b - a)[Math.floor(lead.length * 0.12)] ?? 9;
  for (const n of lead) { out.push({ t: n.t, f: n.f, l: n.l }); const k = kick.get(n.t); if (n.t % res === 0 && k && k.s > 0.6 && n.w >= strong || n.g && n.n >= 3 && n.w >= strum && n.t % (res / 2) === 0) out.push({ t: n.t, f: n.f >= 2 ? n.f - 2 : n.f + 2, l: n.l }); }

  // under a held sung note, the strong guitar strikes are tapped on another fret
  if (opts.taps) for (const v of lead) if (v.keep && v.l >= res) { let last = v.t; for (const g of v.keep) if (g.t - v.t >= res / 2 && v.t + v.l - g.t >= res / 4 && S(g.t) - S(last) > 0.19) { const o = [0, 1, 2, 3, 4].filter(f => f !== v.f), i = Math.round((g.p - 45) / 9); taps.push({ t: g.t, f: o[Math.max(0, Math.min(3, i))], l: 0 }); last = g.t; } }
  if (who.drums) {
    const beatHits = new Map(); const add = (m, f, w) => { for (const h of m.values()) if (h.s * w + 0.5 * metric(h.t) > floor + (gtr.size ? 0.55 : 0.3)) { const o = beatHits.get(h.t) || { t: h.t, fs: [], w: 0 }; o.fs.push(f); o.w = Math.max(o.w, h.s * w + metric(h.t)); beatHits.set(h.t, o); } };
    add(kick, 0, 1.1); add(snare, 2, 1); if (solo || opts.density > 0.45) add(hat, 3, 0.62);
    for (const h of beatHits.values()) if (h.fs.length > 1) h.fs = h.fs.filter(f => f !== 3 || h.w > 1.1).slice(0, 2);
    const room = solo ? 0 : Math.max(q16, 0);
    for (const h of thin([...beatHits.values()])) {
      let ok = true, held = null;
      for (const n of lead) { if (n.t > h.t + res) break; if (h.t > n.t && h.t < n.t + n.l) { held = n; break; } if (Math.abs(n.t - h.t) <= room || (h.t >= n.t && h.t < n.t + n.l + room)) { ok = false; break; } }
      if (held) { if (opts.taps && !held.keep && held.l >= 1.5 * res && h.t - held.t >= res / 2 && held.t + held.l - h.t >= res / 2 && h.t % (res / 2) === 0) { const f = held.f <= 2 ? held.f + 1 + (h.fs[0] ? 1 : 0) : held.f - 1 - (h.fs[0] ? 1 : 0); taps.push({ t: h.t, f, l: 0 }); } }
      else if (ok) for (const f of h.fs) out.push({ t: h.t, f, l: 0 });
    }
  }
  const expert = tidy([...out, ...taps]);
  const sections = findSections(an, M, pad, res), d = { Expert: { n: expert, sp: starPower(expert, res) } };
  Object.assign(d, easier(d.Expert, M, res));
  return { d, sections };
}

function tidy(a) {
  const m = new Map(); for (const n of a) { const k = n.t * 8 + n.f, o = m.get(k); if (!o || n.l > o.l) m.set(k, n); }
  const s = sortNotes([...m.values()]), last = {};
  for (const n of s) { const p = last[n.f]; if (p && p.t + p.l >= n.t) p.l = Math.max(0, n.t - p.t - 24); last[n.f] = n; }
  return s;
}

// Hard, Medium and Easy are thinned from Expert, keeping the notes that sit on the beat.
function easier(X, M, res) {
  const G = groupsOf(X.n), out = {};
  const held = new Set(); let hold = null; for (const g of G) { if (hold && g.t < hold) held.add(g.t); const z = Math.max(...g.n.map(n => n.t + n.l)); if (!hold || z > hold) hold = z; }
  for (const [name, gap, frets, chord] of [['Hard', 0.2, 5, 2], ['Medium', 0.36, 4, 2], ['Easy', 0.68, 3, 1]]) {
    const w = g => (g.t % (4 * res) === 0 ? 4 : g.t % res === 0 ? 3 : g.t % (res / 2) === 0 ? 2 : 1) + (g.n.some(n => n.l) ? 1.5 : 0), keep = [];
    const src = name === 'Hard' ? G : G.filter(g => !held.has(g.t)), ts = [];
    for (const g of [...src].sort((a, b) => w(b) - w(a) || a.t - b.t)) { const s = M.sec(g.t); let a = 0, z = ts.length; while (a < z) { const c = a + z >> 1; if (ts[c] < s) a = c + 1; else z = c; } if ((a && s - ts[a - 1] < gap - 0.01) || (a < ts.length && ts[a] - s < gap - 0.01)) continue; ts.splice(a, 0, s); keep.push(g); }
    keep.sort((a, b) => a.t - b.t);
    const n = []; keep.forEach((g, i) => { const nx = keep[i + 1] ? keep[i + 1].t : Infinity, used = new Set();
      for (const o of g.n.slice(0, chord)) { let f = o.f; if (f < 5) { f = frets === 4 ? Math.min(3, f) : frets === 3 ? Math.round(f / 2) : f; if (used.has(f)) f = f ? f - 1 : 1; } used.add(f); n.push({ ...o, f, l: name === 'Hard' ? o.l : Math.max(0, Math.min(o.l, nx - g.t - res / 4)) }); } });
    out[name] = { n: tidy(n), sp: X.sp.map(s => ({ ...s })) };
  }
  return out;
}

// Builds every difficulty from one rhythm the player tapped.
// list: [{t, l, fs?}] in ticks, level: which difficulty that rhythm is, extend: carry it into bars they didn't tap.
const compress = (f, d) => f > 4 ? f : d === 'Medium' ? Math.min(3, f) : d === 'Easy' ? Math.round(f / 2) : f;
function buildFromRhythm(list, level, an, grid, res, opts) {
  const M = new TempoMap(grid.tempo, res), T = s => M.tick(s + grid.pad), S = t => M.sec(t), bar = 4 * res, q = res / 4, end = T(an.dur), R = [...DIFFS].reverse(), mine = R.indexOf(level);
  const near = (a, s, w) => { let b = null; for (const h of a) { if (h.t > s + w) break; if (h.t >= s - w && (!b || h.s > b.s)) b = h; } return b; };
  let base = list.map(k => ({ ...k, mine: true })).sort((a, b) => a.t - b.t);
  if (opts.extend) base = carry(base);

  // Copies the player's bars into untouched ones, matching bars that sound alike.
  function carry(b) {
    const slots = new Map(), add = (h, w) => { const t = T(h.t), n = Math.floor((t + q / 2) / bar), i = Math.min(15, Math.max(0, Math.round((t - n * bar) / q))); if (!slots.has(n)) slots.set(n, new Array(16).fill(0)); slots.get(n)[i] += Math.min(1.3, h.s) * w; };
    an.kick.forEach(h => h.s > .6 && add(h, 1)); an.snare.forEach(h => h.s > .65 && add(h, 1)); an.melody.forEach(h => add(h, 1.2)); (an.guitar || []).forEach(h => h.s > .6 && add(h, 1));
    const has = new Map(); for (const k of b) { const n = Math.floor(k.t / bar); if (!has.has(n)) has.set(n, []); has.get(n).push(k); }
    const nums = [...has.keys()].sort((x, y) => x - y), lo = nums[0], hi = nums[nums.length - 1]; let from = nums;
    if (nums.length >= 3) { const mid = nums.map(n => has.get(n).length).sort((x, y) => x - y)[nums.length >> 1]; from = nums.filter(n => (n !== lo && n !== hi) || has.get(n).length > mid / 2); }
    const zero = new Array(16).fill(0), sum = v => v.reduce((x, y) => x + y, 0), typical = from.map(n => sum(slots.get(n) || zero)).sort((x, y) => x - y)[from.length >> 1] || 1, out = [...b];
    const like = (x, y) => { let xy = 0, xx = 0, yy = 0; for (let i = 0; i < 16; i++) { xy += x[i] * y[i]; xx += x[i] * x[i]; yy += y[i] * y[i]; } return xx && yy ? xy / Math.sqrt(xx * yy) : 0; };
    for (let n = 0; n * bar < end; n++) {
      if (n >= lo && n <= hi) { const a = nums.filter(x => x <= n).pop(), z = nums.find(x => x >= n); if (z - a <= 4) continue; }
      const v = slots.get(n) || zero; if (sum(v) < .25 * typical) continue; // quiet here: leave it empty
      let best = from[0], bv = -1; for (const m of from) { const s = like(v, slots.get(m) || zero) + ((n - m) % 4 === 0 ? .08 : 0) + ((n - m) % 2 === 0 ? .03 : 0); if (s > bv + 1e-9) { bv = s; best = m; } }
      for (const k of has.get(best)) { const t = k.t + (n - best) * bar; if (t < end && S(t) - grid.pad >= 0) out.push({ t, l: k.l, fs: k.fs }); }
    }
    out.sort((x, y) => x.t - y.t); for (let i = 0; i < out.length - 1; i++) if (!out[i].mine && out[i].l && out[i].t + out[i].l > out[i + 1].t - q / 2) out[i].l = Math.max(0, out[i + 1].t - q - out[i].t); return out;
  }

  // Where the song has something to play that the player didn't tap
  const auto = autoChart(an, grid, res, { ...opts, density: .85, taps: false }), cand = new Map(), put = (t, w) => { if (t < end && w > (cand.get(t) || 0)) cand.set(t, w); };
  const metric = t => t % bar === 0 ? 1 : t % res === 0 ? .8 : t % (res / 2) === 0 ? .45 : .1;
  for (const g of groupsOf(auto.d.Expert.n)) put(g.t, 1 + .5 * metric(g.t));
  if (opts.style) { // the player's own taste decides which notes the harder levels add
    const y = opts.style, V = songView(an, grid, res, y.lead); for (let t = Math.ceil(T(0) / q) * q; t < end; t += q) { const s = dot(y.w, slotX(t, V, res)) - y.thr; if (s > -1) put(t, 1.6 + Math.min(1.5, s) + .1 * metric(t)); }
  }
  const offs = new Set(list.map(k => k.t % res));
  for (let i = 0; i < base.length - 1; i++) { const a = base[i].t, d = base[i + 1].t - a; if (d <= bar) for (const p of [2, 4]) if (d / p >= q) for (let x = 1; x < p; x++) { const t = Math.round((a + d * x / p) / 24) * 24; put(t, .15 + .3 * metric(t) + (offs.has(t % res) ? .2 : 0)); } }

  const win = t => Math.floor(t / (2 * bar)), tally = a => { const m = new Map(); for (const k of a) m.set(win(k.t), (m.get(win(k.t)) || 0) + 1); return m; };
  const at = {}; at[mine] = base;
  for (let r = mine + 1; r < 4; r++) { // harder: his rhythm plus what the song is doing around it
    const now = [...at[r - 1]], gap = [0, .3, .17, .095][r], want = tally(now); for (const [k, n] of want) want.set(k, Math.max(1, Math.round(n * .45)));
    for (const [t, w] of [...cand].sort((a, b) => b[1] - a[1] || a[0] - b[0])) {
      if (!(want.get(win(t)) > 0)) continue; let i = now.findIndex(k => k.t >= t); if (i < 0 || (i === 0 && now[0].t !== t)) continue; const nx = now[i], pv = now[i - 1];
      if (nx.t === t || nx.t - pv.t > bar || S(nx.t) - S(t) < gap || S(t) - S(pv.t) < gap || (pv.l && t < pv.t + pv.l + q)) continue;
      now.splice(i, 0, { t, l: 0 }); want.set(win(t), want.get(win(t)) - 1);
    }
    at[r] = now;
  }
  for (let r = mine - 1; r >= 0; r--) { // easier: his rhythm with the in-between notes taken out
    const src = at[r + 1], gap = [.62, .34, .19][r], want = tally(src), keep = []; for (const [k, n] of want) want.set(k, Math.max(1, Math.round(n * .64)));
    for (const k of [...src].sort((a, b) => metric(b.t) + (b.l ? .5 : 0) - metric(a.t) - (a.l ? .5 : 0) || a.t - b.t)) { if (want.get(win(k.t)) <= 0 || keep.some(o => Math.abs(S(o.t) - S(k.t)) < gap - .01)) continue; keep.push(k); want.set(win(k.t), want.get(win(k.t)) - 1); }
    at[r] = keep.sort((a, b) => a.t - b.t);
  }

  // Frets are chosen once on the fullest version, so all the levels feel like the same song.
  const strikes = whoPlays(opts.follow).guitar ? (an.guitar || []).filter(h => h.s >= .6) : [];
  const all = at[3].map(k => { const s = S(k.t) - grid.pad, m = near(strikes, s, .055) || near(an.melody, s, .09), kk = near(an.kick, s, .05), sn = near(an.snare, s, .05); return { t: k.t, fs: k.fs, p: m ? m.p : null, kick: kk && kk.s > .6, snare: sn && sn.s > .65 }; });
  const ph = []; all.forEach((k, i) => { if (i && k.t - all[i - 1].t <= res * 1.1 && ph[ph.length - 1].length < 32) ph[ph.length - 1].push(k); else ph.push([k]); });
  let last = 1, turn = 1; for (const g of ph) { const tuned = g.filter(k => k.p != null); if (tuned.length) fretByPitch(tuned); for (const k of g) { if (k.fs) { k.f = k.fs[0]; } else if (k.p == null) { if (k.snare) k.f = 2; else if (k.kick) k.f = 0; else { if (last + turn > 4 || last + turn < 0) turn = -turn; k.f = last + turn; } } if (k.f < 5) last = k.f; } }
  const byT = new Map(all.map(k => [k.t, k])), d = {};
  R.forEach((name, r) => { const n = []; at[r].forEach((k, i) => { const a = byT.get(k.t); let fs = a.fs ? [...a.fs] : [a.f]; if (!a.fs && r >= 2 && k.t % bar === 0 && a.kick && a.f < 5) fs.push(a.f >= 2 ? a.f - 2 : a.f + 2); if (!r) fs = fs.slice(0, 1); if (r === 1) fs = fs.slice(0, 2);
      if (!(a.fs && r === mine)) fs = [...new Set(fs.map(f => compress(f, name)))]; for (const f of fs) n.push({ t: k.t, f, l: k.l || 0 }); });
    d[name] = { n: tidy(n), sp: [], m: [] }; });
  for (const name of R) d[name].sp = starPower(d[name].n, res);
  return { d, sections: auto.sections, set: new Set(all.filter(k => k.fs).map(k => k.t)) };
}

// ---------- solos ----------
// Notes for a solo between a and z (ticks), several ways. Everything is timed to what the lead plays there.
function soloIdeas(an, grid, res, a, z) {
  const M = new TempoMap(grid.tempo, res), S = t => M.sec(t), T = s => M.tick(s + grid.pad), bpm = M.bpm(a), q = res / 4, inA = t => t >= a - q / 2 && t < z - q / 4, rnd = (() => { let x = 7 + a; return () => (x = (x * 16807) % 2147483647) / 2147483647; })();
  // as fast as is fun to play: the finest grid that stays at or under 10 notes a second
  const sub = [res / 8, res / 6, res / 4, res / 3, res / 2].find(s => bpm / 60 * res / s <= 10.2) || res / 2;
  const raw = [...(an.guitar || []).filter(h => h.s >= .45).map(h => ({ t: T(h.t), e: T(h.e), p: h.p, s: h.s, g: 1 })), ...an.melody.map(n => ({ t: T(n.t), e: T(n.e), p: n.p, s: Math.min(1, n.s), m: 1 }))].filter(h => inA(h.t)).sort((x, y) => x.t - y.t);
  const off = n => raw.reduce((s, h) => s + Math.abs(h.t / n - Math.round(h.t / n)) * n, 0), fine = raw.length > 5 && off(res / 3) < .5 * off(q) ? res / 3 : q, at = new Map();
  for (const h of raw) { const t = Math.max(a, Math.round(h.t / fine) * fine), o = at.get(t); if (!o) at.set(t, { ...h, t }); else at.set(t, { t, s: Math.max(o.s, h.s) + .2, e: Math.max(o.e, h.e), p: h.m ? h.p : o.p, g: o.g || h.g, m: o.m || h.m }); }
  const lead = []; for (const h of [...at.values()].sort((x, y) => x.t - y.t)) { const l = lead[lead.length - 1]; if (l && S(h.t) - S(l.t) < .085) { if (h.s > l.s) lead[lead.length - 1] = h; } else if (h.t < z) lead.push(h); }
  const ps = lead.map(h => h.p).sort((x, y) => x - y), lo = ps[Math.floor(ps.length * .08)] ?? 50, hi = Math.max(lo + 4, ps[Math.floor(ps.length * .92)] ?? 62), high = p => Math.max(0, Math.min(4, (p - lo) / (hi - lo) * 4));
  const pitchAt = t => { let b = null; for (const h of lead) { if (h.t > t) break; b = h; } return b || lead[0]; }, alive = t => { const h = pitchAt(t); return h && (t <= Math.max(h.e, h.t + res) + q || lead.some(x => x.t > t && x.t - t < res / 2)); }, strong = t => { const h = at.get(Math.round(t / fine) * fine); return h ? h.s : 0; };
  const fold = f => { f = ((f % 8) + 8) % 8; return f > 4 ? 8 - f : f; }, close = l => { const n = tidy(l.filter(n => n.t >= a && n.t < z).map(n => ({ ...n, l: Math.max(0, Math.min(n.l || 0, z - n.t - res / 8 | 0)) }))); return n; };
  const last = Math.floor((z - 1) / res) * res, out = [];
  // 1. every note the lead plays
  if (lead.length > 5) { const ph = []; const n = lead.map((h, i) => { const nx = lead[i + 1] ? lead[i + 1].t : z, l = Math.min(Math.round(h.e / q) * q, nx - q) - h.t; return { t: h.t, p: h.p, l: l >= res * .7 ? l : 0 }; }); n.forEach((x, i) => { if (i && x.t - n[i - 1].t <= res && ph[ph.length - 1].length < 16) ph[ph.length - 1].push(x); else ph.push([x]); }); ph.forEach(fretByPitch); for (const p of ph) p.forEach((x, i) => { if (i && x.f === p[i - 1].f && Math.round(x.p) !== Math.round(p[i - 1].p)) x.f = fold(x.f + Math.sign(x.p - p[i - 1].p)); }); out.push({ name: 'Follows the lead', n: close(n.map(({ t, f, l }) => ({ t, f, l }))) }); }
  // runs: one group per beat, turning where the lead turns; `shape` picks the frets of a group
  const runs = (shape, opt = {}) => { const n = []; let prev = -1, dir = 1; const per = Math.round(res / sub); for (let b = Math.floor(a / res) * res; b < z; b += res) { const h = pitchAt(b), x = pitchAt(b + res), c = h ? high(h.p) : 2, d = x && h ? high(x.p) - c : 0; dir = Math.abs(d) > .4 ? Math.sign(d) : -dir; const fs = shape(Math.round(c), dir, per, Math.round((b - a) / res)); for (let i = 0; i < per; i++) { const t = b + i * sub; if (t < a || t >= z || !alive(t)) continue; let f = fs[i % fs.length]; if (f === prev) f = fold(f + (dir || 1)); if (f === prev) f = f ? f - 1 : 1; n.push({ t, f, l: 0, ...(opt.p ? { p: 1 } : {}) }); prev = f; } } return n; };
  const finish = n => { const e = n.filter(x => x.t < last), f = n.find(x => x.t === last); return [...e, { t: last, f: f ? f.f : 4, l: z - last - res / 8 }]; }; // land on a held note
  out.push({ name: 'Shred runs', n: close(finish(runs((c, d, k) => { const s = d > 0 ? Math.min(c, 4 - Math.min(3, k - 1)) : Math.max(c, Math.min(3, k - 1)); return Array.from({ length: k }, (_, i) => fold(s + d * i)); }))) });
  out.push({ name: 'Two-hand tapping', n: close(finish(runs((c, d, k, b) => { const w = [[0, 2, 4, 2], [1, 3, 4, 3], [0, 1, 4, 1], [0, 3, 4, 3]][(Math.floor(b / 2) + (c > 2 ? 1 : 0)) % 4]; return k % 3 ? w : (d > 0 ? [w[0], w[1], w[2]] : [w[2], w[1], w[0]]); }, { p: 1 }))) });
  // 3. climb for most of a bar, then let the top note ring
  { const n = runs((c, d, k, b) => Array.from({ length: k }, (_, i) => fold(Math.floor(b % 4) * (k > 3 ? 2 : 1) + i))), bar = 4 * res, up = Math.round(res / sub) % 3 ? 2.5 * res : 8 / 3 * res, o0 = Math.floor(a / res) * res, o = []; for (const x of n) { const w = (x.t - o0) % bar; if (w < up - 1) o.push(x); } for (let b = o0; b < z; b += bar) { const t = b + up; if (t >= a && t < z - q) { const y = o.filter(x => x.t < t).pop(), h = pitchAt(t), f = h ? Math.max(2, Math.round(high(h.p))) : 4; o.push({ t, f: y && y.f === f ? (f === 4 ? 3 : f + 1) : f, l: Math.min(bar + b, z) - t - q }); } } out.push({ name: 'Climb and hold', n: close(o) }); }
  // 4. chord hits where the lead is loudest, quick licks in between
  { const top = lead.map(h => h.s).sort((x, y) => y - x)[Math.floor(lead.length * .3)] ?? 9, r = runs((c, d, k) => Array.from({ length: k }, (_, i) => fold(c + d * i))), o = [], hit = lead.filter(h => h.s >= top && h.t % (res / 2) === 0); let used = -1e9; for (const h of hit) { if (h.t - used < res) continue; const f = Math.min(3, Math.round(high(h.p) * .75)); o.push({ t: h.t, f, l: 0 }, { t: h.t, f: f < 3 ? f + (rnd() < .4 ? 2 : 1) : 4, l: 0 }); used = h.t; } const c = o.map(x => x.t); for (const x of r) if (!c.some(t => x.t > t - q && x.t < t + res * .5)) o.push(x); if (hit.length > 1) out.push({ name: 'Chords and licks', n: close(finish(o)) }); }
  // 5. trills that move with the tune
  out.push({ name: 'Trills', n: close(finish(runs((c, d, k, b) => { const s = Math.max(0, Math.min(3, c - (d < 0 ? 1 : 0))); return b % 4 === 3 ? Array.from({ length: k }, (_, i) => fold(s + i)) : Array.from({ length: k }, (_, i) => s + i % 2); }))) });
  return out.filter(x => groupsOf(x.n).length > 3).map(x => ({ name: x.name, speed: x.n.length / Math.max(.1, S(z) - S(a)), d: { Expert: { n: x.n }, ...easier({ n: x.n, sp: [] }, M, res) } }));
}
// The stretch that most sounds like an instrumental lead: busy guitar, little singing on top. Returns { a, z } or null.
function soloSpot(an, grid, res, skip) {
  const M = new TempoMap(grid.tempo, res), bar = 4 * res, T = s => M.tick(s + grid.pad), n = Math.floor(T(an.dur) / bar), g = new Array(n).fill(0), v = new Array(n).fill(0), hits = (an.guitar || []).filter(h => h.s >= .6);
  for (const h of hits) { const b = Math.floor(T(h.t) / bar); if (b >= 0 && b < n) g[b] += h.s; }
  let i = 0; for (const m of an.melody) { while (i < hits.length - 1 && hits[i].t < m.t - .06) i++; const own = hits[i] && Math.abs(hits[i].t - m.t) < .06, x = T(m.t), y = T(m.e); for (let b = Math.floor(x / bar); b <= Math.floor(y / bar) && b < n; b++) if (b >= 0) v[b] += Math.max(0, Math.min(y, (b + 1) * bar) - Math.max(x, b * bar)) / bar * (own ? -.25 : 1); }
  const ref = [...g].sort((x, y) => x - y)[Math.floor(n * .85)] || 1; let best = null; for (const w of [8, 4]) for (let b = 2; b + w < n; b++) { const a = b * bar, z = (b + w) * bar; if (skip.some(s => s.t < z && s.t + s.l > a)) continue; let s = 0, low = 9; for (let k = b; k < b + w; k++) { const x = Math.min(1.2, g[k] / ref) - 1.3 * v[k]; s += x; low = Math.min(low, x); } s = s / w + .25 * Math.min(0, low) + (w === 8 ? .05 : 0) + (b > n * .45 ? .08 : 0) + (b % 4 === 2 % 4 ? 0 : 0); if (g[b] < .3 * ref) s -= .3; if (!best || s > best.s) best = { a, z, s }; }
  return best;
}

// One difficulty made a little easier or harder. D: { n, sp }; more: note lists to take extra notes from, best first.
// Changes are spread over the song, so no single part turns into a wall of notes or an empty hole.
function relevel(D, up, { M, res, level, more, an, pad }) {
  const G = groupsOf(sortNotes(D.n.map(n => ({ ...n })))), bar = 4 * res, win = t => Math.floor(t / (2 * bar)), sec = t => M.sec(t), step = Math.max(2, Math.round(G.length * .17)), top = level === 'Easy' ? 2 : level === 'Medium' ? 3 : 4;
  const metric = t => t % bar === 0 ? 1 : t % res === 0 ? .8 : t % (res / 2) === 0 ? .45 : .1, loud = new Map(); if (an) for (const [l, w] of [[an.guitar || [], .5], [an.snare, .35], [an.kick, .35], [an.melody, .35]]) for (const h of l) { const t = Math.round(M.tick(h.t + pad) / (res / 4)) * res / 4; loud.set(t, (loud.get(t) || 0) + w * Math.min(1.2, h.s)); }
  const worth = t => metric(t) + (loud.get(t) || 0), tally = l => { const m = new Map(); for (const g of l) m.set(win(g.t), (m.get(win(g.t)) || 0) + 1); return m; }, len = g => Math.max(...g.n.map(n => n.l));
  let out = G, changed = 0;
  if (up) {
    const cand = new Map(); more.forEach((l, i) => { for (const g of groupsOf(sortNotes([...l]))) if (!cand.has(g.t)) cand.set(g.t, { t: g.t, n: [{ ...g.n[0], f: Math.min(compress(g.n[0].f, level), g.n[0].f > 4 ? 7 : top), l: 0 }], w: worth(g.t) + .8 * (more.length - i) }); });
    const list = [...cand.values()].sort((a, b) => b.w - a.w || a.t - b.t), had = tally(G), used = new Map(), room = w => Math.max(1, Math.ceil((had.get(w) || 0) * .34)); out = [...G];
    const at = t => { let a = 0, z = out.length; while (a < z) { const c = a + z >> 1; if (out[c].t < t) a = c + 1; else z = c; } return a; };
    for (const gap of [.5, .36, .29, .22, .17, .13, .1]) { if (changed >= step || gap < { Easy: .3, Medium: .17, Hard: .12, Expert: .09 }[level]) break; for (const c of list) { if (changed >= step) break; const i = at(c.t), p = out[i - 1], x = out[i]; if (x && x.t === c.t || (used.get(win(c.t)) || 0) >= room(win(c.t))) continue; if (p && (sec(c.t) - sec(p.t) < gap - .012 || c.t < p.t + len(p) + res / 8) || x && sec(x.t) - sec(c.t) < gap - .012) continue; out.splice(i, 0, c); used.set(win(c.t), (used.get(win(c.t)) || 0) + 1); changed++; } }
    if (level !== 'Easy') { let k = Math.max(1, Math.round(G.length * .05)); for (const g of G.filter(g => g.n.length === 1 && g.n[0].f < 5 && g.t % res === 0).sort((a, b) => worth(b.t) - worth(a.t) || a.t - b.t)) { if (!k) break; if (!changed && !G.length) break; const n = g.n[0], f = n.f + 2 <= top ? n.f + 2 : n.f - 2; if (f < 0) continue; g.n.push({ ...n, f }); k--; changed++; } }
  } else {
    const min = 8, had = tally(G), used = new Map(), gone = new Set(), room = w => Math.max(1, Math.ceil((had.get(w) || 0) * .3)), near = i => Math.min(i ? sec(G[i].t) - sec(G[i - 1].t) : 9, i < G.length - 1 ? sec(G[i + 1].t) - sec(G[i].t) : 9), rank = G.map((g, i) => ({ i, t: g.t, w: worth(g.t) + (len(g) ? 1.2 : 0) + 1.5 * Math.min(1, near(i)) })).sort((a, b) => a.w - b.w || a.t - b.t);
    for (const pass of [0, 1]) for (const r of rank) { if (changed >= step || G.length - changed <= min) break; const w = win(r.t); if (gone.has(r.i) || (used.get(w) || 0) >= room(w) || !pass && (gone.has(r.i - 1) || gone.has(r.i + 1))) continue; gone.add(r.i); used.set(w, (used.get(w) || 0) + 1); changed++; }
    out = G.filter((_, i) => !gone.has(i)); let k = Math.round(out.filter(g => g.n.length > 1).length * .25) || (out.some(g => g.n.length > 1) ? 1 : 0); for (const g of out.filter(g => g.n.length > 1).sort((a, b) => worth(a.t) - worth(b.t))) { if (!k) break; g.n.length = g.n.length - 1; k--; changed++; }
  }
  return changed ? { ...D, n: tidy(out.flatMap(g => g.n)) } : null;
}

function starPower(notes, res) {
  const bar = 4 * res, g = groupsOf(notes), sp = []; if (!g.length) return sp; const last = g[g.length - 1].t; let b = Math.ceil(g[0].t / bar) + 3;
  while ((b + 3) * bar < last) { const a = b * bar, n = g.filter(x => x.t >= a && x.t < a + 2 * bar); if (n.length >= 5) { const z = n[n.length - 1]; sp.push({ t: n[0].t, l: z.t - n[0].t + res / 8 }); b += 11; } else b++; }
  return sp;
}

function findSections(an, M, pad, res) {
  const bar = 4 * res, n = Math.floor(M.tick(an.dur + pad) / bar), V = [];
  for (let i = 0; i < n; i++) { const a = Math.max(0, Math.floor((M.sec(i * bar) - pad) * an.featRate)), z = Math.max(a + 1, Math.floor((M.sec((i + 1) * bar) - pad) * an.featRate)), v = new Array(18).fill(0); let c = 0; for (let j = a; j < z && j < an.feats.length; j++) { an.feats[j].forEach((x, k) => v[k] += x); c++; } V.push(v.map((x, k) => c ? x / c * (k < 12 ? 0.8 : 1) : 0)); }
  const nov = V.map((_, i) => { if (i < 2 || i > n - 3) return 0; let s = 0; const w = Math.min(4, i, n - i); for (let k = 0; k < 18; k++) { let a = 0, b = 0; for (let j = 0; j < w; j++) { a += V[i - 1 - j][k]; b += V[i + j][k]; } s += ((a - b) / w) ** 2; } return Math.sqrt(s); });
  const first = Math.max(0, Math.floor(M.tick(pad) / bar + 0.01)), cuts = [first];
  for (const i of nov.map((_, i) => i).sort((a, b) => nov[b] - nov[a])) { if (cuts.length > n / 10 + 1) break; if (nov[i] > 0 && cuts.every(c => Math.abs(c - i) >= 6)) cuts.push(i); }
  return cuts.sort((a, b) => a - b).map((c, i) => ({ t: c * bar, x: 'section Part ' + (i + 1) }));
}

// ---- .chart text ----
const TRACK = d => d + 'Single';
function writeChart(S, stream, lead) {
  const L = [], esc = s => String(s || '').replace(/["\r\n]/g, "'"), sec = (n, a) => L.push(`[${n}]`, '{', ...a.map(x => '  ' + x), '}');
  sec('Song', [`Name = "${esc(S.title)}"`, `Artist = "${esc(S.artist)}"`, `Charter = "${esc(S.charter)}"`, 'Offset = 0', `Resolution = ${S.res}`, 'Player2 = bass', 'Difficulty = 0', 'PreviewStart = 0', 'PreviewEnd = 0', 'Genre = "rock"', 'MediaType = "cd"', `MusicStream = "${esc(stream)}"`, ...(lead ? [`GuitarStream = "${esc(lead)}"`] : [])]);
  sec('SyncTrack', [...S.ts.map(x => [x.t, 0, `${x.t} = TS ${x.n}${x.d && x.d !== 4 ? ' ' + Math.log2(x.d) : ''}`]), ...S.tempo.map(x => [x.t, 1, `${x.t} = B ${Math.round(x.b * 1000)}`])].sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(x => x[2]));
  sec('Events', [...S.events].sort((a, b) => a.t - b.t).map(e => `${e.t} = E "${esc(e.x)}"`));
  for (const d of DIFFS) { const D = S.d[d]; if (!D || !D.n.length) continue; const a = [];
    for (const g of groupsOf(D.n)) { for (const n of g.n) a.push([g.t, 1, `${g.t} = N ${n.f} ${n.l}`]); if (g.n.some(n => n.h)) a.push([g.t, 2, `${g.t} = N 5 0`]); if (g.n.some(n => n.p)) a.push([g.t, 3, `${g.t} = N 6 0`]); }
    for (const s of D.sp) a.push([s.t, 0, `${s.t} = S 2 ${s.l}`]);
    for (const x of D.solo || []) { const g = D.n.filter(n => n.t >= x.t && n.t < x.t + x.l); if (!g.length) continue; const t = g.map(n => n.t); a.push([Math.min(...t), 4, `${Math.min(...t)} = E solo`], [Math.max(...t), 5, `${Math.max(...t)} = E soloend`]); }
    sec(TRACK(d), a.sort((x, y) => x[0] - y[0] || x[1] - y[1]).map(x => x[2])); }
  for (const [k, a] of Object.entries(S.raw || {})) sec(k, a);
  return L.join('\r\n') + '\r\n';
}
function readChart(txt) {
  const S = { title: '', artist: '', charter: '', res: 192, pad: 0, tempo: [], ts: [], events: [], d: {}, raw: {}, offset: 0 };
  for (const d of DIFFS) S.d[d] = { n: [], sp: [] };
  const re = /\[([^\]\r\n]+)\]\s*\{([\s\S]*?)\r?\n\s*\}/g; let m, any = false;
  while (m = re.exec(txt)) {
    any = true; const name = m[1].trim(), lines = m[2].split(/\r?\n/).map(x => x.trim()).filter(Boolean), diff = DIFFS.find(d => TRACK(d) === name);
    if (name === 'Song') for (const l of lines) { const k = l.match(/^(\w+)\s*=\s*"?(.*?)"?$/); if (!k) continue; if (k[1] === 'Name') S.title = k[2]; if (k[1] === 'Artist') S.artist = k[2]; if (k[1] === 'Charter') S.charter = k[2]; if (k[1] === 'Resolution') S.res = +k[2] || 192; if (k[1] === 'Offset') S.offset = +k[2] || 0; }
    else if (name === 'SyncTrack') for (const l of lines) { let k = l.match(/^(\d+)\s*=\s*B\s+(\d+)/); if (k) S.tempo.push({ t: +k[1], b: k[2] / 1000 }); k = l.match(/^(\d+)\s*=\s*TS\s+(\d+)(?:\s+(\d+))?/); if (k) S.ts.push({ t: +k[1], n: +k[2], d: k[3] ? 2 ** k[3] : 4 }); }
    else if (name === 'Events') for (const l of lines) { const k = l.match(/^(\d+)\s*=\s*E\s+"?(.*?)"?$/); if (k) S.events.push({ t: +k[1], x: k[2].replace(/^\[(section .*)\]$/, '$1') }); }
    else if (diff) { const D = S.d[diff], h = new Set(), p = new Set(); let open = null; for (const [t, x] of lines.map(l => l.match(/^(\d+)\s*=\s*E\s+"?(solo|soloend)"?$/)).filter(Boolean).map(k => [+k[1], k[2]]).sort((a, b) => a[0] - b[0])) { if (x === 'solo') { if (open == null) open = t; } else if (open != null) { (D.solo = D.solo || []).push({ t: open, l: t - open + 1 }); open = null; } }
      for (const l of lines) { let k = l.match(/^(\d+)\s*=\s*N\s+(\d+)\s+(\d+)/); if (k) { const f = +k[2]; if (f === 5) h.add(+k[1]); else if (f === 6) p.add(+k[1]); else if (f < 5 || f === 7) D.n.push({ t: +k[1], f, l: +k[3] }); } k = l.match(/^(\d+)\s*=\s*S\s+2\s+(\d+)/); if (k) D.sp.push({ t: +k[1], l: +k[2] }); } for (const n of D.n) { if (h.has(n.t)) n.h = 1; if (p.has(n.t)) n.p = 1; } sortNotes(D.n); }
    else S.raw[name] = lines;
  }
  if (!any) throw new Error('That .chart file could not be read.');
  S.tempo.sort((a, b) => a.t - b.t); if (!S.tempo.length || S.tempo[0].t) S.tempo.unshift({ t: 0, b: S.tempo[0] ? S.tempo[0].b : 120 }); if (!S.ts.length || S.ts[0].t) S.ts.unshift({ t: 0, n: 4 });
  return S;
}
if (typeof module !== 'undefined') module.exports = { TempoMap, buildGrid, autoChart, easier, buildFromRhythm, writeChart, readChart, DIFFS };

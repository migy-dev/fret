// Zip in and out, and audio encoding for the Clone Hero folder. No libraries.
const CRC = (() => { const t = new Uint32Array(256); for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ c >>> 1 : c >>> 1; t[i] = c >>> 0; } return t; })();
const crc32 = u => { let c = ~0; for (let i = 0; i < u.length; i++) c = CRC[(c ^ u[i]) & 255] ^ c >>> 8; return ~c >>> 0; };
function makeZip(files) { // [{name, data:Uint8Array}], stored
  const te = new TextEncoder(), parts = [], dir = []; let at = 0, size = 0;
  for (const f of files) {
    const n = te.encode(f.name), c = crc32(f.data), h = new DataView(new ArrayBuffer(30)), d = new DataView(new ArrayBuffer(46));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x800, true); h.setUint16(12, 0x5a21, true); h.setUint32(14, c, true); h.setUint32(18, f.data.length, true); h.setUint32(22, f.data.length, true); h.setUint16(26, n.length, true);
    d.setUint32(0, 0x02014b50, true); d.setUint16(4, 20, true); d.setUint16(6, 20, true); d.setUint16(8, 0x800, true); d.setUint16(14, 0x5a21, true); d.setUint32(16, c, true); d.setUint32(20, f.data.length, true); d.setUint32(24, f.data.length, true); d.setUint16(28, n.length, true); d.setUint32(42, at, true);
    parts.push(h.buffer, n, f.data); dir.push(d.buffer, n); at += 30 + n.length + f.data.length; size += 46 + n.length;
  }
  const e = new DataView(new ArrayBuffer(22)); e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, size, true); e.setUint32(16, at, true);
  return new Blob([...parts, ...dir, e.buffer], { type: 'application/zip' });
}
async function readZip(blob) {
  const u = new Uint8Array(await blob.arrayBuffer()), v = new DataView(u.buffer); let e = u.length - 22; while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('That zip could not be read.');
  let o = v.getUint32(e + 16, true); const n = v.getUint16(e + 10, true), out = [], td = new TextDecoder();
  for (let i = 0; i < n; i++) {
    const m = v.getUint16(o + 10, true), cs = v.getUint32(o + 20, true), nl = v.getUint16(o + 28, true), xl = v.getUint16(o + 30, true), cl = v.getUint16(o + 32, true), h = v.getUint32(o + 42, true), name = td.decode(u.subarray(o + 46, o + 46 + nl));
    o += 46 + nl + xl + cl; if (name.endsWith('/') || name.includes('__MACOSX')) continue;
    const a = h + 30 + v.getUint16(h + 26, true) + v.getUint16(h + 28, true); let b = new Blob([u.subarray(a, a + cs)]);
    if (m === 8) b = await new Response(b.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob(); else if (m) continue;
    out.push(new File([b], name.split('/').pop()));
  }
  return out;
}
function wavBytes(buf) {
  const c = buf.numberOfChannels, n = buf.length, u = new Uint8Array(44 + n * c * 2), v = new DataView(u.buffer), s = (o, t) => { for (let i = 0; i < 4; i++) u[o + i] = t.charCodeAt(i); };
  s(0, 'RIFF'); v.setUint32(4, 36 + n * c * 2, true); s(8, 'WAVE'); s(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, c, true); v.setUint32(24, buf.sampleRate, true); v.setUint32(28, buf.sampleRate * c * 2, true); v.setUint16(32, c * 2, true); v.setUint16(34, 16, true); s(36, 'data'); v.setUint32(40, n * c * 2, true);
  const ch = Array.from({ length: c }, (_, i) => buf.getChannelData(i)); let o = 44; for (let i = 0; i < n; i++) for (let k = 0; k < c; k++, o += 2) v.setInt16(o, Math.max(-1, Math.min(1, ch[k][i])) * 32767, true); return u;
}
const OCRC = (() => { const t = new Uint32Array(256); for (let i = 0; i < 256; i++) { let c = i << 24; for (let k = 0; k < 8; k++) c = c & 0x80000000 ? c << 1 ^ 0x04c11db7 : c << 1; t[i] = c >>> 0; } return t; })();
async function opusBytes(buf, progress) { // buf: 48 kHz stereo; returns Ogg Opus, or null where the browser can't
  if (typeof AudioEncoder === 'undefined') return null;
  const cfg = { codec: 'opus', sampleRate: 48000, numberOfChannels: 2, bitrate: 192000 };
  try { if (!(await AudioEncoder.isConfigSupported(cfg)).supported) return null; } catch { return null; }
  const packs = []; let head = null, err = null;
  const enc = new AudioEncoder({ output: (c, m) => { const u = new Uint8Array(c.byteLength); c.copyTo(u); packs.push({ u, n: Math.round((c.duration || 20000) * 0.048) }); const d = m && m.decoderConfig && m.decoderConfig.description; if (d && !head) head = d instanceof ArrayBuffer ? new Uint8Array(d.slice(0)) : new Uint8Array(d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength)); }, error: e => err = e });
  enc.configure(cfg); const L = buf.getChannelData(0), R = buf.getChannelData(1), N = 48000, total = buf.length + 4800;
  for (let i = 0; i < total && !err; i += N) { const n = Math.min(N, total - i), a = new Float32Array(n * 2); if (i < L.length) { a.set(L.subarray(i, Math.min(L.length, i + n)), 0); a.set(R.subarray(i, Math.min(R.length, i + n)), n); } const d = new AudioData({ format: 'f32-planar', sampleRate: 48000, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round(i / 0.048), data: a }); enc.encode(d); d.close(); if (enc.encodeQueueSize > 8) await new Promise(r => setTimeout(r, 0)); progress && progress(i / total); }
  if (!err) await enc.flush().catch(e => err = e); if (err || !packs.length) return null; enc.close();
  if (!head || String.fromCharCode(...head.slice(0, 8)) !== 'OpusHead') { head = new Uint8Array(19); head.set(new TextEncoder().encode('OpusHead')); head[8] = 1; head[9] = 2; new DataView(head.buffer).setUint16(10, 312, true); new DataView(head.buffer).setUint32(12, 48000, true); }
  const pre = new DataView(head.buffer, head.byteOffset).getUint16(10, true), out = []; let seq = 0;
  const page = (ps, gran, flag) => { const lace = []; for (const p of ps) { let n = p.length; while (n >= 255) { lace.push(255); n -= 255; } lace.push(n); } const len = ps.reduce((s, p) => s + p.length, 0), u = new Uint8Array(27 + lace.length + len), v = new DataView(u.buffer); u.set([79, 103, 103, 83, 0, flag]); v.setBigInt64(6, BigInt(gran), true); v.setUint32(14, 0x46524554, true); v.setUint32(18, seq++, true); u[26] = lace.length; u.set(lace, 27); let o = 27 + lace.length; for (const p of ps) { u.set(p, o); o += p.length; } let c = 0; for (let i = 0; i < u.length; i++) c = (c << 8 ^ OCRC[c >>> 24 ^ u[i]]) >>> 0; v.setUint32(22, c, true); out.push(u); };
  page([head], 0, 2); const tag = new Uint8Array(8 + 4 + 4 + 4); tag.set(new TextEncoder().encode('OpusTags')); new DataView(tag.buffer).setUint32(8, 4, true); tag.set(new TextEncoder().encode('fret'), 12); page([tag], 0, 0);
  let cur = [], lace = 0, g = 0; packs.forEach((p, i) => { cur.push(p.u); lace += Math.floor(p.u.length / 255) + 1; g += p.n; const last = i === packs.length - 1; if (last || lace > 200) { page(cur, last ? Math.min(g, pre + buf.length) : g, last ? 4 : 0); cur = []; lace = 0; } });
  const u = new Uint8Array(out.reduce((s, p) => s + p.length, 0)); let o = 0; for (const p of out) { u.set(p, o); o += p.length; } return u;
}
// An original practice loop, so there is something to play with before a song is added.
async function demoSong(bpm = 124, start = 0.41, bars = 16, wobble = 0) {
  const c = new OfflineAudioContext(2, Math.round(44100 * (start + bars * 240 / bpm + 1.5)), 44100), q = 60 / bpm, T = b => start + b * q + wobble * Math.sin(b / 9), truth = { kick: [], snare: [], mel: [], one: T(0) };
  const nb = c.createBuffer(1, 44100, 44100), nd = nb.getChannelData(0); let sd = 7; for (let i = 0; i < nd.length; i++) { sd = (sd * 16807) % 2147483647; nd[i] = sd / 1073741823.5 - 1; }
  const osc = (type, f, t, d, g, pan = 0, slide = 0, cut = 0) => { const o = c.createOscillator(), a = c.createGain(), p = c.createStereoPanner(); o.type = type; if (slide) { o.frequency.setValueAtTime(f * 2 ** (-slide / 12), t); o.frequency.exponentialRampToValueAtTime(f, t + 0.06); } else o.frequency.value = f; a.gain.setValueAtTime(0, t); a.gain.linearRampToValueAtTime(g, t + 0.006); a.gain.setValueAtTime(g, t + Math.max(0.01, d - 0.05)); a.gain.linearRampToValueAtTime(0, t + d); p.pan.value = pan; let n = o; if (cut) { const l = c.createBiquadFilter(); l.frequency.value = cut; n.connect(l); n = l; } n.connect(a).connect(p).connect(c.destination); o.start(t); o.stop(t + d + 0.02); };
  const noise = (t, d, g, hp, pan = 0) => { const s = c.createBufferSource(), a = c.createGain(), f = c.createBiquadFilter(), p = c.createStereoPanner(); s.buffer = nb; f.type = 'highpass'; f.frequency.value = hp; a.gain.setValueAtTime(g, t); a.gain.exponentialRampToValueAtTime(0.001, t + d); p.pan.value = pan; s.connect(f).connect(a).connect(p).connect(c.destination); s.start(t, 0, d + 0.02); };
  const kick = t => { const o = c.createOscillator(), a = c.createGain(); o.frequency.setValueAtTime(150, t); o.frequency.exponentialRampToValueAtTime(46, t + 0.09); a.gain.setValueAtTime(0.75, t); a.gain.exponentialRampToValueAtTime(0.001, t + 0.24); o.connect(a).connect(c.destination); o.start(t); o.stop(t + 0.26); };
  const hz = m => 440 * 2 ** ((m - 69) / 12), roots = [40, 36, 43, 38], third = [3, 4, 4, 4];
  const riff = [[0, 64, .5], [.5, 67, .5], [1, 71, .75], [1.75, 69, .25], [2, 67, .5], [2.5, 69, .5], [3, 71, 1], [4, 72, .5], [4.5, 71, .5], [5, 67, 1.5], [6.5, 64, .5], [7, 67, 1], [8, 74, .5], [8.5, 71, .5], [9, 67, .5], [9.5, 71, .5], [10, 74, 2], [12, 76, .5], [12.5, 74, .5], [13, 69, 2.5]];
  for (let b = 0; b < bars; b++) { const k = b * 4, r = roots[b % 4], full = b >= 4 && b < bars - 1;
    for (const x of full ? [0, 1.5, 2] : [0, 2]) { kick(T(k + x)); truth.kick.push(T(k + x)); }
    if (b >= 2) for (const x of [1, 3]) { noise(T(k + x), 0.16, 0.42, 1300); osc('triangle', 190, T(k + x), 0.09, 0.3); truth.snare.push(T(k + x)); }
    for (let x = 0; x < 4; x += 0.5) noise(T(k + x), 0.045, 0.13, 8000, 0.3);
    for (let x = 0; x < 4; x += 0.5) osc('sawtooth', hz(r), T(k + x), q * 0.42, 0.13, 0, 0, 420);
    if (full) for (const n of [0, third[b % 4], 7]) { osc('sawtooth', hz(r + 24 + n), T(k), q * 3.8, 0.028, -0.8, 0, 1500); osc('sawtooth', hz(r + 24 + n) * 1.004, T(k), q * 3.8, 0.028, 0.8, 0, 1500); } }
  for (let b = 2; b + 4 <= bars; b += 4) for (const [x, m, d] of riff) { if (b + Math.floor(x / 4) >= bars - 1) continue; const t = T(b * 4 + x); osc('square', hz(m), t, d * q * 0.94, 0.1, 0, d > 1 ? 2 : 0, 2600); truth.mel.push([t, m, d * q]); }
  const buf = await c.startRendering(); buf.truth = truth; return buf;
}

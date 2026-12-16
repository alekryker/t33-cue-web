// Hot cues inside MP3 files, in the ID3 frames Serato DJ uses. Same layout as backend/t33/serato.
// Only the two marker frames change: every other frame and all audio bytes are copied as they are.
const M1 = "Serato Markers_", M2 = "Serato Markers2", enc = new TextEncoder(), dec = new TextDecoder();
const latin = (b) => { let s = ""; for (const c of b) s += String.fromCharCode(c); return s; }, bytes = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
const u32 = (n) => Uint8Array.of(n >>> 24, n >>> 16 & 255, n >>> 8 & 255, n & 255), r32 = (d, i) => d[i] * 2 ** 24 + (d[i + 1] << 16 | d[i + 2] << 8 | d[i + 3]);
const s32 = (n) => Uint8Array.of(n >>> 21 & 127, n >>> 14 & 127, n >>> 7 & 127, n & 127), rs = (d, i) => d[i] << 21 | d[i + 1] << 14 | d[i + 2] << 7 | d[i + 3];
const fail = (code) => { throw new Error(code); }, same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const unsync = (d) => { const o = []; for (let i = 0; i < d.length; i++) { o.push(d[i]); if (d[i] === 255 && d[i + 1] === 0) i++; } return Uint8Array.from(o); };

/** [start, end) of the audio: everything between the ID3v2 tags and the ID3v1 tag. */
export function payload(d) {
  let a = 0, z = d.length; while (a + 10 <= d.length && latin(d.subarray(a, a + 3)) === "ID3") a += 10 + rs(d, a + 6) + (d[a + 5] & 16 ? 10 : 0);
  if (z >= 128 && latin(d.subarray(z - 128, z - 125)) === "TAG") z -= 128; return [Math.min(a, z), z];
}
function frames(d) {
  if (latin(d.subarray(0, 3)) !== "ID3") return { ver: 3, end: 0, list: [] };
  const ver = d[3], flags = d[5], end = 10 + rs(d, 6); if (ver !== 3 && ver !== 4 || flags & 16 || end > d.length) fail("TAG");
  let b = d.subarray(10, end), i = 0; if (ver === 3 && flags & 128) b = unsync(b);
  if (flags & 64) i = ver === 3 ? 4 + r32(b, 0) : rs(b, 0);
  const walk = (size) => { const list = []; let k = i; while (k + 10 <= b.length && b[k]) { const id = latin(b.subarray(k, k + 4)), n = size(b, k + 4); if (!/^[A-Z0-9]{3}[A-Z0-9 ]$/.test(id) || k + 10 + n > b.length) return null; const raw = b.slice(k, k + 10 + n); if (ver === 4 && flags & 128) raw[9] |= 2; list.push({ id, raw }); k += 10 + n; } for (let j = k; j < b.length; j++) if (b[j]) return null; return list; };
  return { ver, end, list: (ver === 4 ? walk(rs) ?? walk(r32) : walk(r32)) ?? fail("TAG") }; // some programs write v2.4 sizes the v2.3 way
}
function geob({ raw }, ver) {
  let d = raw.subarray(10); const f = raw[9]; if (ver === 4) { if (f & 12) return null; if (f & 1) d = d.subarray(4); if (f & 2) d = unsync(d); } else if (f & 224) return null;
  const w = d[0] === 1 || d[0] === 2 ? 2 : 1; let i = d.indexOf(0, 1) + 1; if (!i) return null;
  const text = () => { let k = i; while (k + w <= d.length && (d[k] || w === 2 && d[k + 1])) k += w; const t = d.subarray(i, k); i = k + w; return w === 1 ? latin(t) : new TextDecoder(d[0] === 2 ? "utf-16be" : "utf-16").decode(t); };
  text(); const desc = text(); return { desc, data: d.slice(i) };
}

// ------------------------------------------------------------------ Markers2
function parse2(raw) {
  if (raw[0] !== 1 || raw[1] !== 1) fail("CUES"); const z = raw.indexOf(0, 2); let s = latin(raw.subarray(2, z < 0 ? raw.length : z)).replaceAll("\n", ""); const m = s.length % 4; s += m === 1 ? "A==" : "=".repeat((4 - m) % 4);
  let d; try { d = bytes(atob(s)); } catch { fail("CUES"); } if (!d.length) return []; if (d[0] !== 1 || d[1] !== 1) fail("CUES");
  const out = []; let i = 2; while (i < d.length && d[i]) {
    const j = d.indexOf(0, i); if (j < 0 || j + 5 > d.length) fail("CUES"); const type = latin(d.subarray(i, j)), n = r32(d, j + 1), e = d.slice(j + 5, j + 5 + n); if (e.length !== n) fail("CUES"); i = j + 5 + n;
    out.push(type === "CUE" && n >= 13 ? { type, index: e[1], ms: r32(e, 2), color: e[7] << 16 | e[8] << 8 | e[9], name: dec.decode(e.subarray(12).subarray(0, Math.max(0, e.subarray(12).indexOf(0)))) } : { type, d: e });
  }
  return out;
}
const cut = (s) => { let b = enc.encode(s.replaceAll("\0", "")); if (b.length > 50) { let n = 50; while ((b[n] & 192) === 128) n--; b = b.subarray(0, n); } return b; };
const entry = (e) => { const d = e.d ?? cat([0, e.index], u32(e.ms), [0, e.color >> 16, e.color >> 8 & 255, e.color & 255, 0, 0], cut(e.name), [0]); return cat(enc.encode(e.type), [0], u32(d.length), d); };
function dump2(list, min) {
  let d = cat([1, 1], ...list.map(entry), [0]); if (d.length % 3 === 2) d = cat(d, [0]); let s = btoa(latin(d)).replace(/=+$/, ""); if (d.length % 3 === 1) s = s.slice(0, -1);
  const r = cat([1, 1], bytes(s.match(/.{1,72}/g).join("\n"))), o = new Uint8Array(Math.max(min, r.length + 1)); o.set(r); return o;
}
// ------------------------------------------------------------------ Markers_ (first five pads, older format)
const e7 = (v) => { const a = v >> 16 & 255, b = v >> 8 & 255, c = v & 255; return [a >> 5, (b >> 6 | a << 2) & 127, (c >> 7 | b << 1) & 127, c & 127]; };
const d7 = (x, i) => (((x[i + 1] & 127) >> 2 | (x[i] & 7) << 5) << 16) | (((x[i + 2] & 127) >> 1 | (x[i + 1] & 3) << 6) << 8) | (x[i + 3] & 127) | (x[i + 2] & 1) << 7;
function parse1(r) { if (r[0] !== 2 || r[1] !== 5) fail("CUES"); const n = r32(r, 2); if (r.length < 10 + 22 * n) fail("CUES"); return { rows: Array.from({ length: n }, (_, k) => r.slice(6 + 22 * k, 28 + 22 * k)), foot: r.slice(6 + 22 * n, 10 + 22 * n) }; }
const F5 = [127, 127, 127, 127, 127], PADX = [0, ...F5];
function dump1(cues, old) {
  const out = [Uint8Array.of(2, 5), u32(14)]; for (let k = 0; k < 14; k++) {
    const c = cues.find((x) => x.index === k), l = old?.rows[k];
    out.push(Uint8Array.from(k < 5 ? c ? [0, ...e7(c.ms), ...F5, ...PADX, ...e7(c.color), 1, 0] : [...F5, ...F5, ...PADX, 0, 0, 0, 0, 0, 0] : l && l[0] !== 127 && l[20] === 3 ? [0, ...l.subarray(1, 5), 0, ...l.subarray(6, 10), ...PADX, ...l.subarray(16, 20), 3, +!!l[21]] : [...F5, ...F5, ...PADX, 0, 0, 0, 0, 3, 0]));
  }
  return cat(...out, old?.foot ?? [7, 127, 127, 127]);
}

/** Seconds Serato's clock runs ahead of a decoder that skips the Xing/Info frame and encoder delay. See docs/SERATO.md. */
export function offset(d) {
  const [a, z] = payload(d), end = Math.min(z, a + 8192) - 200; let i = a; while (i < end && !(d[i] === 255 && (d[i + 1] & 230) === 226 && d[i + 2] >> 4 !== 0 && d[i + 2] >> 4 !== 15 && (d[i + 2] >> 2 & 3) !== 3)) i++; if (i >= end) return 0;
  const v = d[i + 1] >> 3 & 3, mono = d[i + 3] >> 6 === 3; if (v === 1) return 0; const sr = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] }[v][d[i + 2] >> 2 & 3], p = i + 4 + (v === 3 ? mono ? 17 : 32 : mono ? 9 : 17);
  if (!["Xing", "Info"].includes(latin(d.subarray(p, p + 4)))) return 0; const f = r32(d, p + 4), q = p + 8 + 4 * (f & 1) + 4 * (f >> 1 & 1) + 100 * (f >> 2 & 1) + 4 * (f >> 3 & 1);
  return ((v === 3 ? 1152 : 576) + (d[q + 21] << 4 | d[q + 22] >> 4) + 529) / sr;
}
function state(d) {
  const t = frames(d), g = t.list.map((f) => f.id === "GEOB" ? geob(f, t.ver) : null), find = (n) => [...g].reverse().find((x) => x?.desc === n)?.data, b2 = find(M2), b1 = find(M1);
  const one = b1 ? parse1(b1) : null; let list = b2 ? parse2(b2) : [];
  if (!b2 && one) list = one.rows.flatMap((r, k) => r[0] === 127 ? [] : r[20] === 3 ? [{ type: "LOOP", d: cat([0, k - 5], u32(d7(r, 1)), u32(d7(r, 6)), [255, 255, 255, 255, 0], u32(d7(r, 16)).subarray(1), [0, +!!r[21], 0]) }] : [{ type: "CUE", index: k, ms: d7(r, 1), color: d7(r, 16), name: "" }]);
  return { t, g, one, list, min: Math.max(470, b2?.length ?? 0) };
}
/** Cues stored in the file, in decoder time. */
export function read(d) { const o = offset(d); return state(d).list.filter((e) => e.type === "CUE").map((e) => ({ index: e.index, ms: e.ms, time: Math.max(0, e.ms / 1000 - o), from: Math.max(0, e.ms / 1000 - o), color: e.color, name: e.name })); }

/** A copy of the file whose eight pads are exactly `cues` ({index, time, color, name}). Checked before it is returned. */
export function write(d, cues) {
  const s = state(d), o = offset(d), want = cues.map((c) => ({ type: "CUE", index: c.index, ms: c.ms != null && c.time === c.from ? c.ms : Math.round(Math.max(0, c.time + o) * 1000), color: c.color, name: dec.decode(cut(c.name)) })).sort((a, b) => a.index - b.index); if (want.some((c) => !(c.index >= 0 && c.index < 8))) fail("CUES");
  const is = (n) => s.list.filter((e) => e.type === n), loops = is("LOOP").sort((a, b) => a.d[1] - b.d[1]), rest = s.list.filter((e) => !["CUE", "LOOP", "COLOR"].includes(e.type)), color = is("COLOR"); if (!color.length) color.push({ type: "COLOR", d: Uint8Array.of(0, 255, 255, 255) }); if (!rest.some((e) => e.type === "BPMLOCK")) rest.push({ type: "BPMLOCK", d: Uint8Array.of(0) });
  const frame = (desc, data) => { const b = cat([0], enc.encode("application/octet-stream"), [0, 0], enc.encode(desc), [0], data); return cat(enc.encode("GEOB"), (s.t.ver === 4 ? s32 : u32)(b.length), [0, 0], b); };
  const keep = s.t.list.filter((_, i) => ![M1, M2].includes(s.g[i]?.desc)).map((f) => s.t.ver === 4 ? cat(f.raw.subarray(0, 4), s32(f.raw.length - 10), f.raw.subarray(8)) : f.raw);
  const body = cat(...keep, frame(M1, dump1(want, s.one)), frame(M2, dump2([...color, ...want, ...loops, ...rest], s.min)), new Uint8Array(1024)), out = cat(enc.encode("ID3"), [s.t.ver, 0, 0], s32(body.length), body, d.subarray(s.t.end));
  const [a, z] = payload(d), [p, q] = payload(out), back = state(out), got = back.list.filter((e) => e.type === "CUE"), k2 = back.t.list.filter((_, i) => ![M1, M2].includes(back.g[i]?.desc)).map((f) => f.raw);
  if (!same(d.subarray(a, z), out.subarray(p, q)) || JSON.stringify(got) !== JSON.stringify(want) || k2.length !== keep.length || k2.some((r, i) => !same(r, keep[i]))) fail("VERIFY");
  return out;
}

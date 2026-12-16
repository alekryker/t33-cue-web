// Cue rules: 4 bars in, first hook, then out where this DJ usually leaves a song. Pure functions.
export const PADS = [["A", "4 BAR IN", "#00cc5a"], ["B", "VOCAL START", "#3d7bff"], ["C", "PRE-HOOK", "#e6cf1f"], ["D", "HOOK 1", "#a04dff"], ["E", "HOOK END", "#ff3ea5"], ["F", "4 BAR OUT", "#ff3b3b"], ["G", "END MIX", "#ff9a26"], ["H", "FREE", "#22cfd6"]];
/** Colours written into files: the ones Serato itself offers, as in the Mac app. */
export const FILE_COLOR = [0x00cc00, 0x0044cc, 0xcccc00, 0x8800cc, 0xcc0088, 0xcc0000, 0xcc8800, 0x00cccc];
export const barTime = (g, k) => g.phase + (g.offset + 4 * k) * 60 / g.bpm;
/** A bar number from the analysis, expressed on a grid the user may have corrected since. */
export const onGrid = (a, g, k) => Math.max(0, Math.round((barTime(a, k) - barTime(g, 0)) * g.bpm / 240));
/** Up to four places to leave the song, best first, never before the hook has been heard. */
export const exits = (a, g, hook, len) => (a.exits ?? []).map((x) => onGrid(a, g, x.bar)).filter((k) => k >= (hook == null ? 0 : hook + len)).slice(0, 4);
/** a: analysis, g: grid (may be corrected by hand), hook/len: chosen hook start bar and length, out: exit bar. */
export function plan(a, g, hook, len, duration, out = null) {
  const t = (k) => barTime(g, k), c = {}, put = (p, k) => { if (k >= 0 && t(k) >= 0 && t(k) < duration - 1) c[p] = t(k); };
  const v = Math.min(onGrid(a, g, a.firstVocal), hook ?? 1e9); // a hook is sung, so singing starts there at the latest
  put("A", v >= 4 ? v - 4 : Math.min(onGrid(a, g, a.firstSound), v)); put("B", v);
  if (hook != null) { if (hook - 4 > v) put("C", hook - 4); put("D", hook); put("E", hook + len); }
  const x = out ?? exits(a, g, hook, len)[0] ?? (hook == null ? null : hook + len); if (x != null) { put("F", x); put("G", x + 4); }
  if (c.A != null && c.A === c.B) delete c.A; // no room for four bars before the first vocal
  return c;
}
export function csv(title, bpm, cues) {
  const q = (s) => `"${String(s).replace(/^[=+\-@]/, "'$&").replaceAll('"', '""')}"`;
  return "﻿Title,BPM,Pad,Name,Time,Seconds\r\n" + cues.map((c) => [q(title), bpm.toFixed(2), c.pad, q(c.name), clock(c.time, 3), c.time.toFixed(3)].join(",")).join("\r\n") + "\r\n";
}
export const clock = (s, d = 1) => { const u = Math.round(Math.max(0, s) * 10 ** d) / 10 ** d, m = Math.floor(u / 60); return `${m}:${(u - m * 60).toFixed(d).padStart(d ? 3 + d : 2, "0")}`; };

import { SR } from "./analysis.js?v=3";
import { payload, read, write } from "./mp3cues.js?v=3";
import { FILE_COLOR, PADS, barTime, clock, csv, exits, onGrid, plan } from "./plan.js?v=3";

const $ = (s) => document.querySelector(s), root = $("#app"), KEY = "t33web:";
const store = { get(k) { try { return JSON.parse(localStorage.getItem(KEY + k)); } catch { return null; } }, set(k, v) { try { localStorage.setItem(KEY + k, JSON.stringify(v)); } catch { toast(t("บันทึกในเบราว์เซอร์นี้ไม่ได้", "This browser cannot save your changes")); } } };
let lang = store.get("lang") ?? (navigator.language.startsWith("th") ? "th" : "en");
const t = (th, en) => lang === "th" ? th : en, esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const songs = []; let cur = null, busy = null, sel = null, view = { c: 0, w: 12 };

// ------------------------------------------------------------------ audio
let ctx, node, gain, startAt = 0, startPos = 0, pos = 0, click = false, nextClick = 0, loop = false;
const audio = () => { if (!ctx) { ctx = new AudioContext(); try { navigator.audioSession.type = "playback"; } catch {} } // iPhone: play even when the mute switch is on
  if (!gain) { gain = ctx.createGain(); gain.connect(ctx.destination); } return ctx; };
const now = () => { if (!node) return pos; let x = startPos + Math.max(0, ctx.currentTime - startAt); if (node.loop && x > node.loopEnd) x = node.loopStart + (x - node.loopStart) % (node.loopEnd - node.loopStart); return Math.min(x, cur.buf.duration); };
function stop() { if (node) { pos = now(); node.onended = null; node.stop(); node = null; } }
function play(from = pos) {
  const c = audio(); void c.resume(); stop(); if (from >= cur.buf.duration - .05) from = 0;
  node = c.createBufferSource(); node.buffer = cur.buf; node.connect(gain); startPos = pos = from; startAt = c.currentTime + .01;
  if (loop) { const L = 16 * 60 / cur.g.bpm, k = Math.floor((from - barTime(cur.g, 0)) / L * 4 + .02), a = Math.max(0, barTime(cur.g, k)); if (a + L < cur.buf.duration) { node.loop = true; node.loopStart = a; node.loopEnd = a + L; } }
  const n = node; n.onended = () => { if (node === n) { node = null; pos = 0; paintPlay(); } }; n.start(startAt, from); nextClick = from; view.c = from; paintPlay();
}
function ticks() { // metronome on the detected grid, to check it by ear
  if (!node || !click) return; const p = 60 / cur.g.bpm, x = now(); if (nextClick < x - .05 || nextClick > x + 1) nextClick = x;
  for (let k = Math.ceil((nextClick - cur.g.phase) / p - 1e-6); ; k++) { const b = cur.g.phase + k * p; if (b > x + .15) break; nextClick = b + .001; const o = ctx.createOscillator(), g = ctx.createGain(), w = ctx.currentTime + Math.max(0, b - x); o.frequency.value = (((k - cur.g.offset) % 4) + 4) % 4 ? 1000 : 1600; g.gain.setValueAtTime(.35, w); g.gain.exponentialRampToValueAtTime(.001, w + .05); o.connect(g).connect(ctx.destination); o.start(w); o.stop(w + .06); }
}

// ------------------------------------------------------------------ loading
const worker = new Worker(new URL("./worker.js?v=3", import.meta.url), { type: "module" }), waits = new Map(); let wid = 0;
worker.onmessage = ({ data: d }) => { const w = waits.get(d.id); if (!w) return; if (d.p != null) return w.p(d.p); waits.delete(d.id); d.e ? w.no(new Error(d.e)) : w.ok(d.a); };
worker.onerror = () => { for (const w of waits.values()) w.no(new Error("WORKER")); waits.clear(); };
const analyse = (L, R, p) => new Promise((ok, no) => { const id = ++wid; waits.set(id, { ok, no, p }); worker.postMessage({ id, L, R }, [L.buffer, R.buffer]); });

function shape(buf, n = 6000) { // peak per slice in three bands would need filters; one clear envelope plus a bass layer is enough
  const a = buf.getChannelData(0), b = buf.numberOfChannels > 1 ? buf.getChannelData(1) : a, P = new Float32Array(n), B = new Float32Array(n), s = a.length / n, k = 1 - Math.exp(-2 * Math.PI * 150 / buf.sampleRate); let y = 0, y2 = 0;
  for (let i = 0; i < n; i++) { let m = 0, q = 0; for (let j = Math.floor(i * s), z = Math.floor((i + 1) * s); j < z; j++) { const v = (a[j] + b[j]) / 2; y += k * (v - y); y2 += k * (y - y2); if (v > m) m = v; else if (-v > m) m = -v; const u = y2 < 0 ? -y2 : y2; if (u > q) q = u; } P[i] = m; B[i] = q; }
  return { P, B, n };
}
async function load(files, handles = []) {
  const from = new Map([...files].map((f, i) => [f, handles[i]])), list = [...files].filter((f) => /\.(mp3|wav|m4a|aac|flac|aiff?|ogg|opus)$/i.test(f.name) || f.type.startsWith("audio/")); if (!list.length) return toast(t("ไม่พบไฟล์เสียงที่เลือก", "No audio files in that selection")); if (busy) return;
  stop(); const bad = []; let told = "";
  for (const [i, f] of list.entries()) {
    const step = (text, p) => { busy = { name: f.name, text, p, i, n: list.length }; render(); }; step(t("กำลังเปิดไฟล์", "Opening file"), .02);
    try {
      if (f.size > 250e6) throw new Error("BIG");
      const raw = await f.arrayBuffer(), mp3 = /\.mp3$/i.test(f.name), data = mp3 ? new Uint8Array(raw.slice(0)) : null, [pa, pz] = mp3 ? payload(data) : [0, raw.byteLength];
      // Tags are left out of the identity, so a song keeps its edits after its cues are saved into it.
      const id = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(raw, pa, pz - pa)))].slice(0, 10).map((x) => x.toString(16).padStart(2, "0")).join(""), handle = from.get(f) ?? null;
      let inFile = [], tagError = null; if (mp3) try { inFile = read(data); } catch (e) { tagError = e.message; }
      const old = songs.find((s) => s.id === id); if (old) { Object.assign(old, { data, handle: handle ?? old.handle, file: f.name, tagError }); if (sign(inFile) !== old.sig && inFile.length) fromFile(old, inFile); cur = old; continue; }
      let buf; try { buf = await audio().decodeAudioData(raw); } catch { throw new Error("DECODE"); }
      if (buf.duration < 30) throw new Error("SHORT"); if (buf.duration > 1200) throw new Error("LONG");
      const saved = store.get("s:" + id), s = { id, title: f.name.replace(/\.[^.]+$/, ""), buf, wave: shape(buf), data, handle, file: f.name, tagError, sig: saved?.sig ?? "" };
      if (saved?.v === 2) Object.assign(s, { a: saved.a, g: saved.g, hook: saved.hook, len: saved.len, exit: saved.exit, cues: saved.cues });
      else {
        step(t("กำลังวิเคราะห์", "Analysing"), .15); const o = new OfflineAudioContext(2, Math.ceil(buf.duration * SR), SR), n = o.createBufferSource(); n.buffer = buf; n.connect(o.destination); n.start(); const r = await o.startRendering();
        const a = await analyse(r.getChannelData(0).slice(), r.getChannelData(1).slice(), (p) => { busy.p = .2 + p * .8; const e = $(".bar i"); if (e) e.style.width = busy.p * 100 + "%"; });
        Object.assign(s, { a, g: { bpm: a.bpm, phase: a.phase, offset: a.offset }, hook: a.hooks[0]?.bar ?? null, len: 8, exit: null }); suggest(s); if (saved?.v === 1) Object.assign(s, { g: saved.g, hook: saved.hook, len: saved.len, cues: saved.cues }); // edits made before exits were learned
      }
      if (inFile.length && sign(inFile) !== s.sig) { fromFile(s, inFile); told = t(`ใช้ cue ${s.cues.length} จุดที่มีอยู่ในไฟล์`, `Using the ${s.cues.length} cues already in the file`); } save(s);
      // Decoded audio is large; phones reload the page when a tab holds too much of it.
      songs.push(s); cur = s; const size = () => songs.reduce((n, x) => n + x.buf.length * x.buf.numberOfChannels * 4, 0); while (songs.length > 1 && size() > (navigator.maxTouchPoints > 1 ? 250e6 : 900e6)) songs.shift();
    } catch (e) { console.error(e); bad.push(f.name + ": " + ({ DECODE: t("เบราว์เซอร์นี้เปิดไฟล์ชนิดนี้ไม่ได้", "this browser cannot decode it"), SHORT: t("เพลงสั้นเกินไป", "too short"), LONG: t("ยาวเกิน 20 นาที", "longer than 20 minutes"), BIG: t("ไฟล์ใหญ่เกิน 250 MB", "larger than 250 MB") }[e.message] ?? t("วิเคราะห์ไม่สำเร็จ", "analysis failed"))); }
  }
  busy = null; if (cur) open(cur); else render(); if (bad.length) toast(bad.join("\n"), 8000); else if (told && list.length === 1) toast(told, 4000);
}
function suggest(s) { s.exit ??= exits(s.a, s.g, s.hook, s.len)[0] ?? null; const c = plan(s.a, s.g, s.hook, s.len, s.buf.duration, s.exit); s.cues = PADS.filter(([p]) => c[p] != null).map(([p, n]) => ({ pad: p, name: n, time: c[p] })); }
// ------------------------------------------------------------------ cues inside the file
const sign = (c) => c.map((x) => [x.index, x.ms, x.color, x.name].join()).sort().join("|");
function fromFile(s, list) { s.cues = list.filter((c) => c.index < 8).map((c) => ({ pad: "ABCDEFGH"[c.index], name: c.name || PADS[c.index][1], time: c.time, color: c.color, ms: c.ms, from: c.from, raw: c.name })).sort((a, b) => a.pad < b.pad ? -1 : 1); s.sig = sign(list); }
const pack = (s) => write(s.data, s.cues.map((c) => ({ index: "ABCDEFGH".indexOf(c.pad), time: c.time, from: c.from, ms: c.ms, color: c.color ?? FILE_COLOR["ABCDEFGH".indexOf(c.pad)], name: c.raw ?? c.name })));
const why = (e) => ({ TAG: t("ไฟล์นี้ใช้ ID3 รุ่นที่เว็บยังเขียนไม่ได้ ใช้แอปบน Mac แทน", "This file uses an ID3 version the web page cannot write. Use the Mac app"), CUES: t("อ่านข้อมูล Serato เดิมในไฟล์ไม่เข้าใจ จึงไม่แตะไฟล์นี้", "The Serato data in this file is not understood, so it was left alone"), VERIFY: t("ตรวจไฟล์ที่เขียนไม่ผ่าน จึงยังไม่บันทึก", "The written file failed its check, so nothing was saved"), CHANGED: t("ไฟล์ถูกแก้หลังจากเปิดในเว็บ เลือกเพลงนี้ใหม่ก่อน", "The file changed after you opened it. Choose the song again first"), BACKUP: t("เก็บข้อมูลสำรองไม่ได้ จึงไม่เขียนทับไฟล์", "The backup could not be stored, so the file was not replaced") }[e.message] ?? (e.name === "NotAllowedError" ? t("ยังไม่ได้รับอนุญาตให้แก้ไฟล์", "Permission to change the file was not given") : t("บันทึกไม่สำเร็จ ไฟล์เดิมไม่ถูกแก้", "Saving failed. The original file was not changed")));
function saved(s, out) { s.data = out; fromFile(s, read(out)); save(s); undo = []; if (cur === s) render(); }
const asFile = (s, out) => new File([out], s.file, { type: "audio/mpeg" }), canShare = () => { try { return navigator.maxTouchPoints > 1 && !!navigator.canShare?.({ files: [new File(["x"], "x.mp3", { type: "audio/mpeg" })] }); } catch { return false; } };
async function shareFile() { const s = cur; let out; try { out = pack(s); } catch (e) { return toast(why(e), 6000); } try { await navigator.share({ files: [asFile(s, out)] }); saved(s, out); toast(t("ส่งไฟล์ให้แล้ว ถ้าเลือกบันทึกทับไฟล์เดิม cue จะอยู่ในเพลงนั้น", "File handed over. If you replaced the original, the cues are now in it"), 5000); } catch (e) { if (e.name !== "AbortError") getFile(); } }
function getFile() { const s = cur; try { const out = pack(s), u = URL.createObjectURL(asFile(s, out)), a = document.createElement("a"); a.href = u; a.download = s.file; a.click(); setTimeout(() => URL.revokeObjectURL(u), 60000); saved(s, out); toast(t("ดาวน์โหลดไฟล์ที่มี cue แล้ว", "Downloaded the file with its cues"), 4000); } catch (e) { toast(why(e), 6000); } }
// Desktop Chrome and Edge can write the chosen file itself. The tags it had first are kept in this browser.
const db = () => new Promise((ok, no) => { const r = indexedDB.open("t33web", 1); r.onupgradeneeded = () => r.result.createObjectStore("tags"); r.onsuccess = () => ok(r.result); r.onerror = () => no(new Error("BACKUP")); });
const tags = async (mode, f) => { const d = await db(); try { return await new Promise((ok, no) => { const x = d.transaction("tags", mode), q = f(x.objectStore("tags")); x.oncomplete = () => ok(q.result); x.onerror = x.onabort = () => no(new Error("BACKUP")); }); } finally { d.close(); } };
const equal = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
async function putFile(s, out) {
  if (await s.handle.requestPermission({ mode: "readwrite" }) !== "granted") throw new DOMException("", "NotAllowedError");
  const now = new Uint8Array(await (await s.handle.getFile()).arrayBuffer()); if (!equal(now, s.data)) throw new Error("CHANGED");
  const w = await s.handle.createWritable(); try { await w.write(out); await w.close(); } catch (e) { await w.abort().catch(() => {}); throw e; }
  if (!equal(new Uint8Array(await (await s.handle.getFile()).arrayBuffer()), out)) throw new Error("VERIFY");
}
let writing = false;
async function inPlace() { const s = cur; if (writing) return; writing = true; try { const out = pack(s), [a, z] = payload(s.data); if (!await tags("readonly", (o) => o.get(s.id))) await tags("readwrite", (o) => o.put({ head: s.data.slice(0, a), tail: s.data.slice(z) }, s.id)); await putFile(s, out); s.backup = true; saved(s, out); toast(t("บันทึก cue ลงไฟล์เดิมแล้ว", "Cues saved into the original file"), 4000); } catch (e) { console.error(e); toast(why(e), 7000); } finally { writing = false; } }
async function putBack() { const s = cur; if (writing) return; writing = true; try { const b0 = await tags("readonly", (o) => o.get(s.id)); if (!b0) throw new Error("BACKUP"); const [a, z] = payload(s.data), out = new Uint8Array(b0.head.length + z - a + b0.tail.length); out.set(b0.head); out.set(s.data.subarray(a, z), b0.head.length); out.set(b0.tail, b0.head.length + z - a); await putFile(s, out); await tags("readwrite", (o) => o.delete(s.id)); s.backup = false; s.data = out; s.sig = sign(read(out)); save(s); render(); toast(t("คืนไฟล์เป็นแบบก่อนแก้แล้ว", "The file is back to how it was"), 4000); } catch (e) { console.error(e); toast(why(e), 7000); } finally { writing = false; } }
const colour = (c) => c.color != null ? "#" + c.color.toString(16).padStart(6, "0") : PADS.find((p) => p[0] === c.pad)[2];
const save = (s = cur) => store.set("s:" + s.id, { v: 2, sig: s.sig, exit: s.exit, a: { ...s.a, vocal: s.a.vocal.map((x) => +x.toFixed(2)) }, g: s.g, hook: s.hook, len: s.len, cues: s.cues });
function open(s) { stop(); cur = s; if (s.handle) tags("readonly", (o) => o.get(s.id)).then((x) => { if (x && !s.backup) { s.backup = true; if (cur === s && !busy) render(); } }, () => {}); sel = null; undo = []; pos = s.cues.find((c) => c.pad === "A")?.time ?? 0; view = { c: pos, w: 12 }; render(); }

// ------------------------------------------------------------------ editing
let undo = [];
function edit(f) { undo.push(JSON.stringify([cur.g, cur.hook, cur.len, cur.cues, cur.exit])); if (undo.length > 50) undo.shift(); f(); save(); render(); }
function back() { const x = undo.pop(); if (x) { [cur.g, cur.hook, cur.len, cur.cues, cur.exit] = JSON.parse(x); save(); render(); } }
const snap = (x) => { const p = 60 / cur.g.bpm; return Math.max(0, cur.g.phase + Math.round((x - cur.g.phase) / p) * p); };
const cue = (p) => cur.cues.find((c) => c.pad === p);
function rehook(hook, len) { edit(() => { cur.hook = hook; cur.len = len; if (cur.exit != null && cur.exit < hook + len) cur.exit = null; const moved = cur.exit == null; cur.exit ??= exits(cur.a, cur.g, hook, len)[0] ?? hook + len; place(moved ? "CDEFG" : "CDE"); }); const d = cue("D"); if (d) seek(d.time); }
function leave(k) { edit(() => { cur.exit = k; place("FG"); }); const f = cue("F"); if (f) seek(f.time); }
function place(pads) { const c = plan(cur.a, cur.g, cur.hook, cur.len, cur.buf.duration, cur.exit); for (const p of pads) { cur.cues = cur.cues.filter((x) => x.pad !== p); if (c[p] != null) cur.cues.push({ pad: p, name: PADS.find((x) => x[0] === p)[1], time: c[p] }); } cur.cues.sort((a, b) => a.pad < b.pad ? -1 : 1); }
function seek(x) { x = Math.max(0, Math.min(cur.buf.duration - .05, x)); if (node) play(x); else { pos = view.c = x; } }

function pad(p) { const c = cue(p); sel = p; if (c) { play(c.time); render(); } else edit(() => { cur.cues.push({ pad: p, name: PADS.find((x) => x[0] === p)[1], time: snap(now()) }); cur.cues.sort((a, b) => a.pad < b.pad ? -1 : 1); }); }
function download() { const u = URL.createObjectURL(new Blob([csv(cur.title, cur.g.bpm, cur.cues)], { type: "text/csv" })), a = document.createElement("a"); a.href = u; a.download = cur.title + " - cues.csv"; a.click(); setTimeout(() => URL.revokeObjectURL(u), 5000); }
async function copy() { const s = `${cur.title}  ${cur.g.bpm.toFixed(2)} BPM\n` + cur.cues.map((c) => `${c.pad}  ${clock(c.time, 2)}  ${c.name}`).join("\n"); try { await navigator.clipboard.writeText(s); toast(t("คัดลอกแล้ว", "Copied")); } catch { toast(t("เบราว์เซอร์ไม่ยอมให้คัดลอก", "The browser blocked copying")); } }
let tt; function toast(s, ms = 2500) { $(".toast")?.remove(); const e = document.createElement("div"); e.className = "toast"; e.role = "status"; e.style.whiteSpace = "pre-line"; e.textContent = s; document.body.append(e); clearTimeout(tt); tt = setTimeout(() => e.remove(), ms); }

// ------------------------------------------------------------------ view
const I = { play: '<svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M3 1.5v11l9-5.5z" fill="currentColor"/></svg>', pause: '<svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M3 2h3v10H3zM8 2h3v10H8z" fill="currentColor"/></svg>' };
const b = (act, label, o = {}) => `<button data-a="${act}" ${o.v != null ? `data-v="${o.v}"` : ""} ${o.on != null ? `aria-pressed="${o.on}"` : ""} ${o.off ? "disabled" : ""} ${o.aria ? `aria-label="${o.aria}"` : ""} class="${o.c ?? ""}">${label}</button>`;
function render() {
  document.documentElement.lang = lang; $("#lang").textContent = lang === "th" ? "English" : "ไทย"; const focus = document.activeElement?.dataset, scroll = $(".songs")?.scrollLeft ?? 0;
  const pick = `<input id="file" type="file" accept="audio/*,.mp3,.wav,.m4a,.aac,.flac,.aif,.aiff" multiple hidden>`;
  if (busy) { root.innerHTML = `<div class="drop" role="status"><h1>${esc(busy.name)}</h1><p class="dim">${busy.text}${busy.n > 1 ? ` ${busy.i + 1}/${busy.n}` : ""}</p><div class="bar"><i style="width:${busy.p * 100}%"></i></div></div>`; return; }
  if (!cur) { root.innerHTML = `<div class="drop"><h1>${t("หาจุดเข้า Hook และจุดออกของเพลง", "Find the mix-in, hook and mix-out")}</h1><p class="dim">${t("เลือกเพลงจากเครื่องนี้ ระบบหา BPM จังหวะ เสียงร้อง และแนะนำ cue ให้ ทุกอย่างทำในเบราว์เซอร์ เพลงไม่ถูกอัปโหลด", "Choose songs from this device to get BPM, beats, vocals and suggested cues. Everything runs in your browser; songs are never uploaded.")}</p>${b("pick", t("เลือกเพลง", "Choose songs"), { c: "red" })}<p class="dim">${t("หรือลากไฟล์มาวาง MP3, M4A, WAV", "or drop files here: MP3, M4A, WAV")}</p>${pick}</div>${facts()}`; return; }
  const s = cur, g = s.g, hb = (x) => onGrid(s.a, g, x.bar), low = s.a.gridConf < .6 || s.a.downConf < .6, wob = s.a.steady < .7, h = s.a.hooks, outs = exits(s.a, g, s.hook, s.len), fa = cue("F")?.time;
  root.innerHTML = `<div class="row">${b("pick", t("เพิ่มเพลง", "Add songs"), { c: "red" })}<div class="songs">${songs.length > 1 ? songs.map((x, i) => b("song", `<span>${esc(x.title)}</span>`, { v: i, on: x === s })).join("") : ""}</div>${pick}</div>
  <section class="panel"><h1>${esc(s.title)}</h1><div class="facts num"><div><b>${g.bpm.toFixed(Math.abs(g.bpm - Math.round(g.bpm)) < .005 ? 0 : 2)}</b><span>BPM</span></div><div><b>${clock(s.buf.duration, 0)}</b><span>${t("ความยาว", "Length")}</span></div><div><b id="time">0:00.0</b><span id="bar">${t("ตำแหน่ง", "Position")}</span></div></div>
    ${wob ? `<p class="warn">${t("จังหวะเพลงนี้ไม่คงที่ เส้นจังหวะอาจเลื่อนช่วงท้าย", "This song's tempo drifts, so the beat lines may slip later on")}</p>` : low ? `<p class="warn">${t("จังหวะไม่แน่นอน เปิดเสียงนับแล้วฟังก่อนใช้", "The beat is uncertain. Turn on the click and listen before relying on it")}</p>` : ""}
    <canvas id="over" aria-label="${t("ภาพรวมเพลง", "Song overview")}"></canvas><canvas id="zoom" aria-label="${t("คลื่นเสียงช่วงที่เล่น", "Waveform at the playhead")}"></canvas>
    <div class="row">${b("play", "", { c: "red big", aria: t("เล่นหรือหยุด", "Play or pause") })}${b("bars", t("ถอย 4 ห้อง", "Back 4 bars"), { v: -4 })}${b("bars", t("ไป 4 ห้อง", "Forward 4 bars"), { v: 4 })}${b("loop", t("วน 4 ห้อง", "Loop 4 bars"), { on: loop })}${b("click", t("เสียงนับจังหวะ", "Click"), { on: click })}<span class="sp"></span>${b("zoom", "−", { v: 2, aria: t("ย่อคลื่นเสียง", "Zoom out") })}${b("zoom", "+", { v: .5, aria: t("ขยายคลื่นเสียง", "Zoom in") })}</div></section>
  <section class="panel"><div class="row"><h2>Hot Cue</h2><span class="dim">${t("กด pad ว่างเพื่อวาง cue ตรงตำแหน่งที่เล่น", "Press an empty pad to set a cue at the playhead")}</span></div><div class="pads num">${PADS.map(([p, n, c]) => { const q = cue(p); return `<div class="pad ${q ? "" : "empty"} ${sel === p && q ? "sel" : ""}" style="--c:${q ? colour(q) : c}">${b("pad", `<b>${p} ${q ? clock(q.time, 2) : ""}</b><small>${esc(q?.name ?? t("ว่าง", "Empty"))}</small>`, { v: p })}</div>`; }).join("")}</div>
    <div class="row">${sel && cue(sel) ? `<b>${sel}</b>${b("nudge", t("ถอย 1 จังหวะ", "Back 1 beat"), { v: -1 })}${b("nudge", t("ไป 1 จังหวะ", "Forward 1 beat"), { v: 1 })}${b("move", t("ย้ายมาตำแหน่งที่เล่น", "Move to playhead"))}${b("del", t("ลบ", "Delete"))}` : `<span class="dim">${t("เลือก pad เพื่อแก้", "Select a pad to edit it")}</span>`}<span class="sp"></span>${b("undo", t("เลิกทำ", "Undo"), { off: !undo.length })}${b("reset", t("คืน cue ที่แนะนำ", "Restore suggestions"))}${s.cues.length < 7 ? b("fill", t("เติม pad ว่าง", "Fill empty pads")) : ""}</div></section>
  <section class="panel"><h2>${t("บันทึก cue", "Save the cues")}</h2>${!s.data ? `<p class="dim">${t("บันทึกลงไฟล์เพลงได้เฉพาะ MP3 เพลงนี้บันทึกเป็นรายการได้", "Cues can be saved into MP3 files only. This song can be saved as a list")}</p>` : s.tagError ? `<p class="warn">${why({ message: s.tagError })}</p>` : `<p class="dim">${s.handle ? t("เขียนลงไฟล์เดิมได้เลย ถ้าไฟล์อยู่ใน iCloud Drive เครื่องอื่นจะได้ cue ไปด้วย เก็บข้อมูลเดิมไว้ให้คืนได้ในเบราว์เซอร์นี้", "Writes straight into the original. In iCloud Drive, your other devices get the cues too. The old tags are kept in this browser so you can go back") : canShare() ? t("กดบันทึก เลือก \"บันทึกไปยังไฟล์\" ไปที่โฟลเดอร์เดิมใน iCloud Drive แล้วเลือกแทนที่", "Tap save, choose Save to Files, open the song's folder in iCloud Drive, then choose Replace") : t("เบราว์เซอร์นี้เขียนทับไฟล์เดิมไม่ได้ ดาวน์โหลดแล้วนำไปแทนที่ไฟล์ใน iCloud Drive หรือเปิดเว็บนี้ด้วย Chrome", "This browser cannot replace the original. Download the file and move it into iCloud Drive, or open this page in Chrome")}</p><p class="dim">${t("เสียงไม่ถูกแปลงใหม่ cue เป็นรูปแบบของ Serato DJ", "The audio is not re-encoded. Cues use the Serato DJ format")}</p><p class="warn">${t("ถ้าเปิดเพลงนี้ใน Serato อยู่ ให้ eject ออกจาก deck ก่อนบันทึก แล้วโหลดขึ้นใหม่ ไม่อย่างนั้น Serato จะยังแสดง cue เดิม", "If this song is on a deck in Serato, eject it before saving and load it again afterwards. Otherwise Serato keeps showing the old cues")}</p>`}
    <div class="row">${s.data && !s.tagError ? (s.handle ? b("inplace", t("บันทึกลงไฟล์เดิม", "Save into the original"), { c: "red" }) : canShare() ? b("share", t("บันทึกไฟล์เพลง", "Save the song"), { c: "red" }) : "") + b("getfile", t("ดาวน์โหลด MP3 ที่มี cue", "Download MP3 with cues"), { c: s.handle || canShare() ? "" : "red" }) + (s.handle && s.backup ? b("putback", t("คืนไฟล์ก่อนแก้", "Undo file changes")) : "") : ""}${b("copy", t("คัดลอกรายการ", "Copy list"))}${b("csv", t("บันทึก CSV", "Save CSV"))}</div></section>
  <div class="cols"><section class="panel"><h2>${t("Hook แรกคือท่อนไหน", "Which section is the first hook?")}</h2><div class="hooks num">${h.map((x, i) => b("hook", `<span>${clock(barTime(g, hb(x)))}</span>${i ? "" : `<small class="dim">${t("แนะนำ", "Suggested")}</small>`}`, { v: hb(x), on: s.hook === hb(x) })).join("") || `<p class="dim">${t("ไม่พบท่อนที่น่าจะเป็น Hook", "No likely hook found")}</p>`}</div>${b("hookhere", t("ใช้ตำแหน่งที่เล่นเป็น Hook", "Use the playhead as the hook"))}
    <div class="row"><span class="dim">${t("ความยาว Hook", "Hook length")}</span>${[4, 8, 12, 16].map((n) => b("len", n, { v: n, on: s.len === n, aria: `${n} ${t("ห้อง", "bars")}` })).join("")}<span class="dim">${t("ห้อง", "bars")}</span></div></section>
  <section class="panel"><h2>${t("ออกจากเพลงตรงไหน", "Where do you leave the song?")}</h2><div class="hooks num">${outs.map((k, i) => b("exit", `<span>${clock(barTime(g, k))}</span>${i ? "" : `<small class="dim">${t("แนะนำ", "Suggested")}</small>`}`, { v: k, on: fa != null && Math.abs(fa - barTime(g, k)) < .05 })).join("")}</div>${b("exithere", t("ใช้ตำแหน่งที่เล่นเป็นจุดออก", "Leave at the playhead"))}</section>
  <section class="panel"><h2>${t("แก้จังหวะ", "Fix the beat")}</h2><p class="dim">${t("เปิดเสียงนับจังหวะ เสียงสูงต้องตรงจังหวะแรกของห้อง", "Turn on the click: the high tone should land on beat one")}</p><div class="row">${b("down", t("จังหวะแรกถอย 1", "Beat one back"), { v: -1 })}${b("down", t("จังหวะแรกไป 1", "Beat one forward"), { v: 1 })}</div><div class="row">${b("shift", t("เลื่อนครึ่งจังหวะ", "Shift half a beat"), { v: "h" })}${b("shift", "−5 ms", { v: -.005 })}${b("shift", "+5 ms", { v: .005 })}</div><div class="row"><label class="row"><span class="dim">BPM</span><input id="bpm" class="num" inputmode="decimal" value="${g.bpm.toFixed(2)}" aria-label="BPM"></label></div></section></div>${facts()}`;
  const ss = $(".songs"); if (ss) ss.scrollLeft = scroll; if (focus?.a) root.querySelector(`[data-a="${focus.a}"]${focus.v != null ? `[data-v="${CSS.escape(focus.v)}"]` : ""}`)?.focus({ preventScroll: true }); paintPlay(); canvases();
}
const facts = () => `<p class="dim">${t("วัดกับเพลงจริงที่มี cue ใน Serato: จังหวะตรง 32 จาก 35 เพลงที่ไม่ได้ใช้สอนระบบ ส่วน Hook ที่แนะนำตัวแรกตรงกับแอปบน Mac ราวครึ่งหนึ่ง และอยู่ใน 4 ตัวเลือกราว 8 ใน 10 จุดออกเรียนจาก cue ที่ DJ ตั้งเอง 420 เพลง ตัวแรกตรงพอดีราว 4 ใน 10 และอยู่ใน 4 ตัวเลือกราว 7 ใน 10 ควรฟังก่อนใช้ทุกเพลง", "Checked on real songs prepared in Serato: beats matched on 32 of 35 songs the system was not trained on. The first suggested hook agrees with the Mac app about half the time, and is among the four choices about 8 times in 10. Exits are learned from 420 songs a DJ cued by hand: the first suggestion is exact about 4 times in 10, and among the four choices about 7 in 10. Always listen before you rely on it.")}</p>`;
function paintPlay() { const e = root.querySelector('[data-a="play"]'); if (e) e.innerHTML = node ? I.pause + t("หยุด", "Pause") : I.play + t("เล่น", "Play"); }

let cv = null;
function canvases() { cv = ["over", "zoom"].map((id) => { const c = $("#" + id), r = c.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1); c.width = Math.round(r.width * d); c.height = Math.round(r.height * d); return { c, g: c.getContext("2d"), w: c.width, h: c.height, d }; }); still = null; }
let still = null;
function bars(k, a, z, colour) { const { g, w, h } = k, { P, B, n } = cur.wave, D = cur.buf.duration, v = cur.a.vocal, p = 60 / cur.g.bpm; for (let x = 0; x < w; x++) { const i = Math.floor((a + (z - a) * x / w) / D * n); if (i < 0 || i >= n) continue; let m = 0, q = 0; for (let j = i, e = Math.max(i + 1, Math.floor((a + (z - a) * (x + 1) / w) / D * n)); j < e && j < n; j++) { m = Math.max(m, P[j]); q = Math.max(q, B[j]); } const sing = v[Math.floor((i / n * D - cur.a.phase) / (60 / cur.a.bpm))] > .5; g.fillStyle = sing ? colour : "#5a5a68"; g.fillRect(x, h / 2 - m * h * .46, 1, Math.max(1, m * h * .92)); g.fillStyle = "#00000055"; g.fillRect(x, h / 2 - q * h * .46, 1, q * h * .92); } }
function zoomWave() { // sample-accurate peaks for the visible part
  const { g, w, h } = cv[1], sr = cur.buf.sampleRate, a = cur.buf.getChannelData(0), x0 = view.c - view.w / 2, st = view.w / w, vb = 60 / cur.a.bpm;
  for (let x = 0; x < w; x++) { const i = Math.floor((x0 + x * st) * sr), z = Math.floor((x0 + (x + 1) * st) * sr); if (z <= 0 || i >= a.length) continue; let m = 0; const q = Math.max(1, Math.floor((z - i) / 60)); for (let j = Math.max(0, i); j < z && j < a.length; j += q) { const v = Math.abs(a[j]); if (v > m) m = v; } g.fillStyle = cur.a.vocal[Math.floor((x0 + x * st - cur.a.phase) / vb)] > .5 ? "#7fa8ff" : "#7a7a88"; g.fillRect(x, h / 2 - m * h * .44, 1, Math.max(1, m * h * .88)); }
}
let drag = null;
function draw() {
  requestAnimationFrame(draw); if (!cur || busy || !cv || !cv[0].c.isConnected) return; const x = now(); ticks(); if (node && !drag) view.c = x;
  const e = $("#time"); if (e) { const s = clock(x); if (e.textContent !== s) { e.textContent = s; const k = Math.floor((x - barTime(cur.g, 0)) / (240 / cur.g.bpm) + .01); $("#bar").textContent = `${t("ห้อง", "Bar")} ${k + 1}`; } }
  const key = [x, view.c, view.w, cur.id, cur.cues.length, sel].join(); if (key === still) return; still = key;
  const [o, z] = cv, D = cur.buf.duration;
  if (o.key !== cur.id + o.w) { o.key = cur.id + o.w; o.bg = document.createElement("canvas"); o.bg.width = o.w; o.bg.height = o.h; bars({ ...o, g: o.bg.getContext("2d") }, 0, D, "#7fa8ff"); }
  o.g.clearRect(0, 0, o.w, o.h); o.g.drawImage(o.bg, 0, 0); for (const c of cur.cues) { o.g.fillStyle = colour(c); o.g.fillRect(c.time / D * o.w - o.d, 0, 2 * o.d, o.h); } o.g.fillStyle = "#fff"; o.g.fillRect(x / D * o.w - o.d * .75, 0, 1.5 * o.d, o.h);
  const { g, w, h, d } = z, a = view.c - view.w / 2, X = (s) => (s - a) / view.w * w, p = 60 / cur.g.bpm; g.clearRect(0, 0, w, h); zoomWave();
  for (let k = Math.ceil((a - cur.g.phase) / p); cur.g.phase + k * p < a + view.w; k++) { const one = (((k - cur.g.offset) % 4) + 4) % 4 === 0; if (!one && view.w > 26) continue; g.fillStyle = one ? "#ff303099" : "#ffffff30"; g.fillRect(X(cur.g.phase + k * p), 0, one ? 1.5 * d : d, h); }
  g.font = `600 ${11 * d}px Inter, sans-serif`; const at = {}; for (const c of cur.cues) { const u = X(c.time); if (u < -60 * d || u > w) continue; const r = at[Math.round(u)] = (at[Math.round(u)] ?? -1) + 1; g.fillStyle = colour(c); g.fillRect(u - d, 0, 2 * d, h); g.fillRect(u + r * 20 * d, 0, 18 * d, 16 * d); g.fillStyle = "#000"; g.fillText(c.pad, u + (r * 20 + 5) * d, 12 * d); }
  g.fillStyle = "#fff"; g.fillRect(X(x) - d, 0, 2 * d, h);
}

// ------------------------------------------------------------------ input
const acts = {
  pick: async () => { if (!window.showOpenFilePicker) return $("#file").click(); let h; try { h = await showOpenFilePicker({ multiple: true, types: [{ description: "Audio", accept: { "audio/*": [".mp3", ".wav", ".m4a", ".aac", ".flac", ".aif", ".aiff"] } }] }); } catch (e) { if (e.name !== "AbortError") $("#file").click(); return; } void load(await Promise.all(h.map((x) => x.getFile())), h); },
  inplace: inPlace, share: shareFile, getfile: getFile, putback: putBack,
  fill: () => edit(() => { const keep = cur.cues; suggest(cur); cur.cues = [...keep, ...cur.cues.filter((c) => !keep.some((k) => k.pad === c.pad))].sort((a, b) => a.pad < b.pad ? -1 : 1); }), song: (v) => open(songs[+v]), play: () => { node ? stop() : play(); paintPlay(); }, bars: (v) => seek(now() + v * 240 / cur.g.bpm),
  loop: () => { loop = !loop; if (node) play(now()); render(); }, click: () => { click = !click; render(); }, zoom: (v) => { view.w = Math.max(3, Math.min(48, view.w * v)); },
  pad, nudge: (v) => edit(() => { const c = cue(sel); c.time = Math.max(0, Math.min(cur.buf.duration - .1, c.time + v * 60 / cur.g.bpm)); view.c = c.time; if (!node) pos = c.time; }), move: () => edit(() => { cue(sel).time = snap(now()); }), del: () => edit(() => { cur.cues = cur.cues.filter((c) => c.pad !== sel); }),
  undo: back, reset: () => edit(() => { cur.g = { bpm: cur.a.bpm, phase: cur.a.phase, offset: cur.a.offset }; cur.hook = cur.a.hooks[0]?.bar ?? null; cur.len = 8; cur.exit = null; suggest(cur); sel = null; }), copy, csv: download,
  hook: (v) => rehook(+v, cur.len), len: (v) => rehook(cur.hook, +v), exit: (v) => leave(+v), exithere: () => leave(Math.max(0, Math.round((now() - barTime(cur.g, 0)) / (240 / cur.g.bpm)))),
  hookhere: () => rehook(Math.max(0, Math.round((now() - barTime(cur.g, 0)) / (240 / cur.g.bpm))), cur.len),
  // Suggestions are whole bars, so they move with beat one; cues placed by hand move too, and Undo brings them back.
  down: (v) => edit(() => { const p = 60 / cur.g.bpm * v; cur.g.offset += +v; for (const c of cur.cues) c.time = Math.max(0, c.time + p); }),
  shift: (v) => edit(() => { const d = v === "h" ? 30 / cur.g.bpm : +v; cur.g.phase += d; for (const c of cur.cues) c.time = Math.max(0, c.time + d); }),
};
document.addEventListener("click", (e) => { const x = e.target.closest("[data-a]"); if (x && !x.disabled) acts[x.dataset.a]?.(x.dataset.v); });
$("#lang").onclick = () => { lang = lang === "th" ? "en" : "th"; store.set("lang", lang); render(); };
document.addEventListener("change", (e) => {
  if (e.target.id === "file") { const f = [...e.target.files]; e.target.value = ""; void load(f); }
  if (e.target.id === "bpm") { const v = parseFloat(e.target.value.replace(",", ".")); if (!(v >= 40 && v <= 220)) { toast(t("ใส่ BPM 40 ถึง 220", "Enter a BPM from 40 to 220")); return render(); }
    edit(() => { const g = cur.g, p0 = 60 / g.bpm, p1 = 60 / v, r = Math.abs(v / g.bpm - 2) < .02 ? 2 : Math.abs(v / g.bpm - .5) < .01 ? .5 : 1; if (r === 1) for (const c of cur.cues) c.time = Math.max(0, g.phase + (c.time - g.phase) / p0 * p1); const h = cur.hook == null ? null : barTime(g, cur.hook), o = cur.exit == null ? null : barTime(g, cur.exit); g.bpm = v; g.offset = Math.round(g.offset * r); if (h != null && r !== 1) cur.hook = Math.max(0, Math.round((h - barTime(g, 0)) * v / 240)); if (o != null && r !== 1) cur.exit = Math.round((o - barTime(g, 0)) * v / 240); }); }
});
document.addEventListener("keydown", (e) => { if (!cur || busy || e.target.matches?.("input") || e.metaKey && e.key !== "z" || e.ctrlKey && e.key !== "z" || e.altKey) return; const k = e.key; if ((e.metaKey || e.ctrlKey) && k === "z") { e.preventDefault(); back(); } else if (k === " ") { e.preventDefault(); acts.play(); } else if (/^[1-8]$/.test(k)) pad("ABCDEFGH"[k - 1]); else if (k === "ArrowLeft" || k === "ArrowRight") { e.preventDefault(); seek(now() + (k === "ArrowLeft" ? -1 : 1) * 60 / cur.g.bpm); } else if ((k === "Delete" || k === "Backspace") && sel && cue(sel)) acts.del(); });
for (const n of ["dragover", "drop", "dragleave"]) document.addEventListener(n, (e) => { e.preventDefault(); $(".drop")?.classList.toggle("over", n === "dragover"); if (n === "drop") { const f = [...e.dataTransfer.files], it = [...e.dataTransfer.items].filter((i) => i.kind === "file"); void Promise.all(it.map((i) => i.getAsFileSystemHandle?.().catch(() => null) ?? null)).then((h) => load(f, h.length === f.length ? h : [])); } });
document.addEventListener("pointerdown", (e) => { const id = e.target.id; if (id !== "over" && id !== "zoom" || !cur) return; e.target.setPointerCapture(e.pointerId); drag = { id, x: e.clientX, c: now(), was: !!node }; if (id === "over") scrub(e); else stop(); });
function scrub(e) { const r = e.target.getBoundingClientRect(), x = (e.clientX - r.left) / r.width * cur.buf.duration; stop(); pos = view.c = Math.max(0, Math.min(cur.buf.duration - .05, x)); }
document.addEventListener("pointermove", (e) => { if (!drag) return; if (drag.id === "over") return scrub(e); const r = e.target.getBoundingClientRect(); pos = view.c = Math.max(0, Math.min(cur.buf.duration - .05, drag.c - (e.clientX - drag.x) / r.width * view.w)); });
for (const n of ["pointerup", "pointercancel"]) document.addEventListener(n, () => { if (!drag) return; const w = drag.was; drag = null; if (w) play(pos); paintPlay(); });
addEventListener("resize", () => { if (cur && !busy && $("#over")) canvases(); });
render(); requestAnimationFrame(draw);

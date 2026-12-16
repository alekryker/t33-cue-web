// node web/test.mjs: cue rules and the analyser on a synthetic song.
import assert from "node:assert/strict"; import fs from "node:fs";
import { analyse, SR } from "./src/analysis.js"; import { barTime, clock, csv, onGrid, plan } from "./src/plan.js";
const g = { bpm: 120, phase: .5, offset: 0 }, a = { ...g, firstVocal: 8, firstSound: 0 };
assert.deepEqual(plan(a, g, 16, 8, 300), { A: 8.5, B: 16.5, C: 24.5, D: 32.5, E: 48.5, F: 48.5, G: 56.5 });
assert.equal(plan(a, g, 4, 8, 300).B, 8.5, "singing never starts after the hook"); assert.equal(plan(a, g, 16, 8, 50).G, undefined, "no cue past the end"); assert.equal(plan({ ...a, firstVocal: 0 }, g, null, 8, 300).A, undefined);
assert.ok(Object.values(plan({ ...a, offset: -2, firstVocal: 0 }, { ...g, offset: -2 }, 0, 8, 300)).every((t) => t >= 0));
assert.equal(onGrid(a, { ...g, bpm: 240 }, 8), 16); assert.equal(barTime(g, 1), 2.5); assert.equal(clock(59.96), "1:00.0"); assert.equal(clock(234, 0), "3:54"); assert.ok(csv('=x"', 90, [{ pad: "A", name: "n", time: 1 }]).includes(`"'=x"""`));
const e = { ...a, exits: [{ bar: 20 }, { bar: 48 }, { bar: 40 }] }; assert.equal(plan(e, g, 16, 8, 300).F, barTime(g, 48), "no exit before the hook is over"); assert.equal(plan(e, g, 16, 8, 300, 40).G, barTime(g, 44)); assert.equal(plan(e, g, 16, 8, 300).E, 48.5);
const W = JSON.parse(fs.readFileSync(new URL("./src/weights.json", import.meta.url))), n = SR * 90, L = new Float32Array(n), p = 60 / 93;
for (let k = 0; .2 + k * p < 90; k++) for (let i = 0, o = Math.round((.2 + k * p) * SR); i < 3000 && o + i < n; i++) { const t = i / SR; L[o + i] += k % 2 ? .4 * (Math.random() * 2 - 1) * Math.exp(-t * 40) : .8 * Math.sin(2 * Math.PI * 55 * t) * Math.exp(-t * 18); }
const r = analyse(L, L.slice(), W), off = (r.phase - .2) / p; assert.ok(Math.abs(r.bpm - 93) < .05, `bpm ${r.bpm}`); assert.ok(Math.abs(off - Math.round(off)) * p < .02, `phase off by ${off}`); assert.ok(r.exits.length && r.hooks.length && r.vocal.every((v) => v >= 0 && v <= 1));
console.log("ok");
// ---- cues inside MP3 files
import { payload, read, write } from "./src/mp3cues.js";
const audio = Uint8Array.from({ length: 5000 }, (_, i) => i % 251), want = [{ index: 0, time: 1.5, color: 0xcc00, name: "IN" }, { index: 7, time: 200.123, color: 0xcccc, name: "ฮุก" }], plain = write(audio, want);
assert.deepEqual(read(plain).map(({ index, ms, color, name }) => ({ index, ms, color, name })), [{ index: 0, ms: 1500, color: 0xcc00, name: "IN" }, { index: 7, ms: 200123, color: 0xcccc, name: "ฮุก" }]);
assert.deepEqual(plain.slice(...payload(plain)), audio); assert.deepEqual(write(plain, read(plain)), plain, "saving twice changes nothing"); assert.equal(read(write(plain, [])).length, 0);
const v22 = plain.slice(); v22[3] = 2; assert.throws(() => write(v22, want), /TAG/); const broken = plain.slice(); broken[new TextDecoder("latin1").decode(broken).indexOf("Serato Markers2") + 16] = 9; assert.throws(() => write(broken, want), /CUES/);
console.log("cues ok");

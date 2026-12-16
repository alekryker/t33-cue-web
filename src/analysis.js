// Track analysis that runs entirely in the browser (and in Node for the accuracy check).
export const SR = 22050, HOP = 256, N = 1024, FPS = SR / HOP;
const MEL = 36;

function fft(re, im, cos, sin) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let len = 2; len <= n; len <<= 1) {
    const h = len >> 1, st = n / len;
    for (let i = 0; i < n; i += len) for (let k = 0, x = 0; k < h; k++, x += st) {
      const a = i + k, b = a + h, r = re[b] * cos[x] - im[b] * sin[x], m = re[b] * sin[x] + im[b] * cos[x];
      re[b] = re[a] - r; im[b] = im[a] - m; re[a] += r; im[a] += m;
    }
  }
}

/** Log band energies for the centre (L+R) and side (L-R) signals, plus 12 chroma bins, per 11.6 ms frame. */
export function features(L, R, progress = () => {}) {
  const T = Math.max(1, Math.floor(L.length / HOP)), H = N / 2, cos = new Float32Array(H), sin = new Float32Array(H), win = new Float32Array(N);
  for (let i = 0; i < H; i++) { cos[i] = Math.cos(2 * Math.PI * i / N); sin[i] = -Math.sin(2 * Math.PI * i / N); }
  for (let i = 0; i < N; i++) win[i] = .5 - .5 * Math.cos(2 * Math.PI * i / N);
  const mel = (f) => 1127 * Math.log(1 + f / 700), lo = mel(30), hi = mel(10500), band = new Int16Array(H).fill(-1), chroma = new Int8Array(H).fill(-1);
  for (let k = 1; k < H; k++) { const f = k * SR / N; if (f < 10500) band[k] = Math.max(0, Math.min(MEL - 1, Math.floor((mel(f) - lo) / (hi - lo) * MEL))); if (f > 180 && f < 2200) chroma[k] = ((Math.round(12 * Math.log2(f / 440)) % 12) + 12) % 12; }
  const M = new Float32Array(T * MEL), S = new Float32Array(T * MEL), C = new Float32Array(T * 12), E = new Float32Array(T), re = new Float32Array(N), im = new Float32Array(N);
  for (let t = 0; t < T; t++) {
    const o = t * HOP - H;
    for (let i = 0; i < N; i++) { const l = L[o + i] || 0, r = R[o + i] || 0; re[i] = (l + r) * .5 * win[i]; im[i] = (l - r) * .5 * win[i]; }
    fft(re, im, cos, sin);
    for (let k = 1; k < H; k++) { // the two real signals share one transform
      const b = band[k]; if (b < 0) continue;
      const a = re[k], c = im[k], d = re[N - k], e = im[N - k], p = ((a + d) ** 2 + (c - e) ** 2) / 4, q = ((c + e) ** 2 + (d - a) ** 2) / 4;
      M[t * MEL + b] += p; S[t * MEL + b] += q; E[t] += p + q; if (chroma[k] >= 0) C[t * 12 + chroma[k]] += p;
    }
    if (t % 2000 === 0) progress(t / T);
  }
  for (let i = 0; i < M.length; i++) { M[i] = Math.log(1e-3 + M[i]); S[i] = Math.log(1e-3 + S[i]); }
  return { T, M, S, C, E };
}

const median = (a) => { const b = Float64Array.from(a).sort(); return b.length ? b[b.length >> 1] : 0; };
const pct = (a, p) => { const b = Float64Array.from(a).sort(); return b[Math.min(b.length - 1, Math.floor(p * b.length))]; };
const at = (a, x) => { const i = Math.floor(x), f = x - i; return i < 0 || i + 1 >= a.length ? 0 : a[i] * (1 - f) + a[i + 1] * f; };

function onset({ T, M }, b0, b1) {
  const o = new Float32Array(T);
  for (let t = 2; t < T; t++) { let s = 0; for (let b = b0; b < b1; b++) { const d = M[t * MEL + b] - Math.max(M[(t - 2) * MEL + b], b ? M[(t - 2) * MEL + b - 1] : -99, b < MEL - 1 ? M[(t - 2) * MEL + b + 1] : -99); if (d > 0) s += Math.min(d, 4); } o[t] = s; }
  const w = Math.round(FPS * .4), out = new Float32Array(T); let sum = 0;
  for (let t = 0; t < T + w; t++) { if (t < T) sum += o[t]; if (t - 2 * w - 1 >= 0) sum -= o[t - 2 * w - 1]; const c = t - w; if (c >= 0 && c < T) out[c] = Math.max(0, o[c] - sum / (2 * w + 1)); }
  const n = pct(out, .98) || 1; for (let t = 0; t < T; t++) out[t] = Math.min(out[t] / n, 2);
  return out;
}

function acf(o) {
  const T = o.length, max = Math.min(T - 1, Math.round(FPS * 17)), ac = new Float32Array(max + 2); let z = 1e-9;
  for (let t = 0; t < T; t++) z += o[t] * o[t];
  for (let l = 8; l <= max; l++) { let s = 0; for (let t = l; t < T; t++) s += o[t] * o[t - l]; ac[l] = s / z * T / (T - l); }
  return ac.map((v, i) => i && i < max ? (ac[i - 1] + v + ac[i + 1]) / 3 : v);
}
function tempo(sm) {
  const cand = [], top = [];
  for (let bpm = 58; bpm < 180; bpm += .1) { const p = 60 * FPS / bpm; let s = 0; for (const [m, w] of [[1, 1], [2, 1], [3, .5], [4, 1.3], [8, 1], [16, .7]]) s += w * at(sm, p * m); cand.push([s * Math.exp(-.5 * (Math.log2(bpm / 98) / .75) ** 2), bpm]); }
  cand.sort((x, y) => y[0] - x[0]);
  for (const [, c] of cand) { let b = c; while (b >= 120) b /= 2; while (b < 60) b *= 2; if (top.every((x) => Math.abs(x / b - 1) > .02)) top.push(b); if (top.length > 4) break; }
  return top; // 60 to 120 BPM, the octave a DJ counts bars in
}

const comb = (o, p, ph) => { let s = 0, n = 0; for (let x = ph; x < o.length - 1; x += p) { const i = x | 0, f = x - i; s += o[i] * (1 - f) + o[i + 1] * f; n++; } return n ? s / n : 0; };
function fit(o, bpm) {
  let best = [-1]; const scan = (b0, b1, db, ps) => { for (let b = b0; b <= b1 + 1e-9; b += db) { const p = 60 * FPS / b; for (const ph of ps(p)) { const s = comb(o, p, ((ph % p) + p) % p); if (s > best[0]) best = [s, b, ((ph % p) + p) % p]; } } };
  const every = (st) => (p) => { const r = []; for (let x = 0; x < p; x += st) r.push(x); return r; };
  scan(bpm * .99, bpm * 1.01, .04, every(1)); let [, b, ph] = best; scan(b - .05, b + .05, .005, () => { const r = []; for (let x = ph - 3; x <= ph + 3; x += .25) r.push(x); return r; });
  for (const r of [Math.round(best[1]), Math.round(best[1] * 2) / 2]) if (Math.abs(r - best[1]) < .06) { const k = best; best = [-1]; scan(r, r, 1, () => { const q = []; for (let x = k[2] - 4; x <= k[2] + 4; x += .25) q.push(x); return q; }); if (best[0] < k[0] * .97) best = k; else break; }
  return best;
}

/** Every plausible (tempo, beat phase) pair with the evidence for it. */
export function hypotheses(F) {
  const full = onset(F, 0, MEL), low = onset(F, 0, 4), mid = onset(F, 8, 22), hi = onset(F, 24, MEL), o = full.map((v, i) => v + .6 * low[i]), ac = acf(o), al = acf(low), out = [];
  for (const c of tempo(ac)) {
    const [, bpm, ph] = fit(o, c), p = 60 * FPS / bpm;
    for (const h of [0, .5]) {
      const q = (ph + h * p) % p, x = [1, 2, 3, 4, 6, 8, 12, 16].flatMap((m) => [at(ac, p * m), at(al, p * m)]);
      for (const e of [low, full, mid, hi]) { const a = [0, .25, 1 / 3, .5, 2 / 3, .75].map((f) => comb(e, p, (q + f * p) % p)), m = a.reduce((i, j) => i + j) / 6 + 1e-6; x.push(...a.map((v) => v / m)); }
      // Alternate beats: snares fall on every other beat and kicks on the rest.
      for (const e of [low, mid, hi]) { const a = comb(e, 2 * p, q), b = comb(e, 2 * p, q + p); x.push(Math.abs(a - b) / (a + b + .05)); }
      const l = Math.log2(bpm / 85); x.push(l, l * l, Math.abs(bpm * 2 - Math.round(bpm * 2)) < .03 ? 1 : 0); out.push({ bpm, phase: q, x, o, low, full });
    }
  }
  return out;
}
export function grid(F, w) {
  const hs = hypotheses(F), sc = hs.map((h) => h.x.reduce((s, v, i) => s + v * w[i], 0)), mx = Math.max(...sc), i = sc.indexOf(mx), { o, low, full, bpm } = hs[i], T = F.T, p = 60 * FPS / bpm, ph = hs[i].phase, conf = 1 / sc.reduce((s, v) => s + Math.exp(v - mx), 0);
  // How far the local pulse wanders from one fixed tempo, in milliseconds.
  const win = Math.round(p * 32), drift = []; for (let a = 0; a + win < T; a += win) { const seg = o.subarray(a, a + win); let m = [-1, 0], z = 0; for (let d = -p / 4; d <= p / 4; d += .5) { const v = comb(seg, p, (((ph - a + d) % p) + p) % p); z += v; if (v > m[0]) m = [v, d]; } if (m[0] > .2) drift.push(m[1] / FPS * 1000); }
  const md = median(drift), steady = drift.length ? drift.filter((d) => Math.abs(d - md) < 35).length / drift.length : 0;
  // Flux peaks land about one hop after the hit; 11 ms was the median against hand-set beatgrids.
  return { bpm, period: 60 / bpm, phase: ph / FPS, conf, steady, low, full };
}

/** Per-beat averages of every band; the raw material for downbeats, sections and vocals. */
export function beatFeatures(F, g) {
  const p = g.period * FPS, p0 = g.phase * FPS, n = Math.floor((F.T - 1 - p0) / p), D = MEL * 2 + 12 + 5, B = [];
  for (let k = 0; k < n; k++) {
    const a = Math.max(0, Math.round(p0 + k * p)), z = Math.min(F.T, Math.round(p0 + (k + 1) * p)), v = new Float32Array(D), m = z - a || 1;
    for (let t = a; t < z; t++) { for (let b = 0; b < MEL; b++) { v[b] += F.M[t * MEL + b] / m; v[MEL + b] += F.S[t * MEL + b] / m; } for (let c = 0; c < 12; c++) v[2 * MEL + c] += F.C[t * 12 + c]; }
    let cs = 0; for (let c = 0; c < 12; c++) cs += v[2 * MEL + c] ** 2; cs = Math.sqrt(cs) + 1e-6; for (let c = 0; c < 12; c++) v[2 * MEL + c] /= cs;
    const q = 2 * MEL + 12, pk = (o, x) => { let m = 0; for (let d = -3; d <= 3; d++) m = Math.max(m, o[Math.round(x) + d] || 0); return m; };
    v[q] = pk(g.low, p0 + k * p); v[q + 1] = pk(g.low, p0 + (k + .5) * p); v[q + 2] = pk(g.full, p0 + k * p); v[q + 3] = pk(g.full, p0 + (k + .5) * p);
    let r = 0; for (let b = 10; b < 24; b++) { let s = 0, mu = v[b]; for (let t = a; t < z; t++) s += (F.M[t * MEL + b] - mu) ** 2; r += Math.sqrt(s / m); } v[q + 4] = r / 14;
    B.push(v);
  }
  return B;
}
export { MEL, median, pct };

const mean = (a) => { let s = 0; for (const v of a) s += v; return a.length ? s / a.length : 0; };
const dot = (x, w) => { let s = 0; for (let i = 0; i < w.length; i++) s += x[i] * w[i]; return s; };
const soft = (s) => { const m = Math.max(...s), e = s.map((v) => Math.exp(v - m)), z = e.reduce((a, b) => a + b, 0); return e.map((v) => v / z); };
const qt = (a, p) => { const b = Float64Array.from(a).sort(), x = p * (b.length - 1), i = Math.floor(x); return b[i] + (b[Math.min(i + 1, b.length - 1)] - b[i]) * (x - i); };

export function downbeat(B, w) {
  const n = B.length, E = B.map((v) => mean(v.subarray(0, MEL)));
  const nov = (a, z, W) => {
    const D = z - a, cs = new Float64Array((n + 1) * D); for (let k = 0; k < n; k++) for (let d = 0; d < D; d++) cs[(k + 1) * D + d] = cs[k * D + d] + B[k][a + d];
    const o = new Float64Array(n); for (let k = 1; k < n; k++) { const i = Math.max(0, k - W), j = Math.min(n, k + W); let s = 0; for (let d = 0; d < D; d++) s += ((cs[j * D + d] - cs[k * D + d]) / (j - k) - (cs[k * D + d] - cs[i * D + d]) / (k - i)) ** 2; o[k] = Math.sqrt(s); }
    const m = mean(o) + 1e-6; return o.map((v) => v / m);
  };
  const thr = qt(E, .9) - 4, fa = Math.max(0, E.findIndex((v) => v > thr)), q = 2 * MEL, big = nov(0, MEL, 16);
  const cols = [nov(0, MEL, 1), nov(0, MEL, 4), big, nov(q, q + 12, 1), nov(q, q + 12, 4), E.map((v, i) => i ? Math.max(0, v - E[i - 1]) : 0)];
  for (let i = 0; i < 4; i++) { const c = B.map((v) => v[q + 12 + i]), m = mean(c) + 1e-6; cols.push(c.map((v) => v / m)); }
  const lm = []; for (let k = 2; k < n - 2; k++) if (big[k] === Math.max(...big.slice(Math.max(0, k - 8), k + 9))) lm.push(k); lm.sort((a, b) => big[b] - big[a]); lm.length = Math.min(lm.length, 14);
  const s = [0, 1, 2, 3].map((p) => { const x = cols.map((c) => { let t = 0, m = 0; for (let k = p; k < n; k += 4) { t += c[k]; m++; } return m ? t / m : 0; }); x.push(lm.length ? lm.filter((k) => k % 4 === p).length / lm.length : 0, +(p === 0), +(fa % 4 === p), +((((n - p) % 4) + 4) % 4 === 0)); return dot(x, w); });
  const pr = soft(s), p = pr.indexOf(Math.max(...pr)); return { offset: p, conf: pr[p] };
}

/** 0..1 likelihood of singing or rap for every beat. */
export function vocals(B, w, bias) {
  const n = B.length, E = B.map((v) => mean(v.subarray(0, MEL))), thr = qt(E, .9) - 12, on = B.filter((_, i) => E[i] > thr), m = new Float64Array(MEL), c = new Float64Array(MEL), x5 = new Float64Array(5), clip = (v, a, b) => Math.max(a, Math.min(b, v));
  for (const v of on) for (let b = 0; b < MEL; b++) { m[b] += v[b] / on.length; c[b] += (v[b] - v[MEL + b]) / on.length; }
  for (const v of B) for (let i = 0; i < 5; i++) x5[i] += v[2 * MEL + 12 + i] / n;
  const X = B.map((v) => { const r = new Float64Array(3 * MEL + 5); for (let b = 0; b < MEL; b++) { const d = v[b] - v[MEL + b]; r[b] = v[b] - m[b]; r[MEL + b] = clip(d - c[b], -6, 6); r[2 * MEL + b] = clip(d, -2, 8) * .5; } for (let i = 0; i < 5; i++) r[3 * MEL + i] = v[2 * MEL + 12 + i] - x5[i]; return r; }), D = 3 * MEL + 5;
  const y = X.map((r, k) => { const a = X[Math.max(0, k - 1)], z = X[Math.min(n - 1, k + 1)]; let s = bias; for (let i = 0; i < D; i++) s += r[i] * w[i] + (a[i] + z[i]) / 2 * w[D + i]; return s; });
  return y.map((_, k) => { let s = 0; [.1, .2, .4, .2, .1].forEach((g, i) => { s += g * y[clip(k + i - 2, 0, n - 1)]; }); return clip(s, 0, 1); });
}

/** Scores every bar as the start of the first hook. */
export function hooks(B, v, p, w) {
  const n = Math.floor((B.length - p) / 4); if (n < 12) return { n, V: [], E: [], first: 0, list: [] };
  const beat = (k, i) => B[p + 4 * k + i], range = (f) => Array.from({ length: n }, (_, k) => f(k)), avg4 = (k, i) => (beat(k, 0)[i] + beat(k, 1)[i] + beat(k, 2)[i] + beat(k, 3)[i]) / 4;
  const b = range((k) => Float64Array.from({ length: MEL }, (_, d) => avg4(k, d))), E = b.map(mean), V = range((k) => mean(v.slice(p + 4 * k, p + 4 * k + 4))), unit = (a, e = 1e-6) => { const s = Math.sqrt(a.reduce((x, y) => x + y * y, 0)); return a.map((x) => x / (s + e)); };
  const mu = Array.from({ length: MEL }, (_, d) => mean(b.map((r) => r[d]))), sd = mu.map((m, d) => Math.sqrt(mean(b.map((r) => (r[d] - m) ** 2)))), b0 = b.map((r) => r.map((x, d) => (x - mu[d]) / (sd[d] + .3)));
  const q = 2 * MEL, c = range((k) => Float64Array.from({ length: 12 }, (_, d) => avg4(k, q + d))), cm = Array.from({ length: 12 }, (_, d) => mean(c.map((r) => r[d]))), ch = c.map((r) => unit(r.map((x, d) => x - cm[d])));
  const cc = range((k) => unit(Float64Array.from({ length: 48 }, (_, i) => beat(k, i >> 2 >= 4 ? 3 : Math.floor(i / 12))[q + i % 12] - cm[i % 12]))), b1 = b0.map((r) => unit(r, 0));
  const SS = range((i) => Float64Array.from({ length: n }, (_, j) => (dot(b1[i], b1[j]) + dot(cc[i], cc[j])) / 2)), R = range(() => new Float64Array(n).fill(-1)), all = [];
  for (let k = 0; k < n - 7; k++) for (let j = 0; j < n - 7; j++) if (Math.abs(j - k) >= 8) { let s = 0; for (let i = 0; i < 8; i++) s += SS[k + i][j + i]; all.push(R[k][j] = s / 8); }
  const ct = all.length ? qt(all, .92) : 1, et = qt(E, .85) - 5, on = Math.max(0, E.findIndex((x) => x > et)), avg = (a, i, j) => mean(a.slice(Math.max(0, i), Math.max(1, Math.min(n, j))));
  const start = (a, t, u) => { for (let k = 0; k < n - 2; k++) if (a[k] > t && (a[k] + a[k + 1]) / 2 > u) return k; return 0; }, fv = Math.max(0, range((k) => k).find((k) => k < n - 1 && (V[k] + V[k + 1]) / 2 > .55) ?? 0), e50 = qt(E, .5), low = range((k) => avg4(k, q + 12)), mod = range((k) => avg4(k, q + 16));
  const nv = (A, k, W) => { if (!k) return 0; const D = A[0].length; let s = 0; for (let d = 0; d < D; d++) { let x = 0, y = 0, i = 0, j = 0; for (let t = k; t < Math.min(n, k + W); t++, i++) x += A[t][d]; for (let t = Math.max(0, k - W); t < k; t++, j++) y += A[t][d]; s += (x / i - y / j) ** 2; } return Math.sqrt(s); };
  const s = [], rows = []; for (let k = 0; k < n - 3; k++) {
    const r = R[k], later = r.slice(k + 1).filter((x) => x > ct).length, ear = r.slice(0, k).filter((x) => x > ct).length, m8 = (x) => +(((x % 8) + 8) % 8 === 0);
    rows.push([nv(b0, k, 1), nv(b0, k, 2), nv(b0, k, 4), nv(b0, k, 8), nv(ch, k, 2), nv(ch, k, 4), nv(ch, k, 8), avg(E, k, k + 8) - e50, k ? avg(E, k, k + 8) - avg(E, k - 4, k) : 0, avg(V, k, k + 4), k ? avg(V, k, k + 4) - avg(V, k - 2, k) : 0, Math.max(...r), Math.min(later, 6), Math.min(ear, 6), +(ear === 0), Math.log1p(k), k / n, (k / n) ** 2, +(k % 4 === 0), +(k % 8 === 0), m8(k - on), m8(k - fv), +(((k - fv) % 4) === 0), +(k === fv), +(k < fv - 1), avg(low, k, k + 4), +(Math.abs(k - fv) <= 1), +(k - fv >= 8 && k - fv <= 10), +(k - fv >= 16 && k - fv <= 17), avg(mod, k, k + 8)]); s.push(dot(rows[k], w));
  }
  const pr = soft(s), list = []; for (const k of pr.map((_, i) => i).sort((x, y) => pr[y] - pr[x])) { if (list.every((x) => Math.abs(x.bar - k) > 1)) list.push({ bar: k, p: pr[k] }); if (list.length === 4) break; }
  return { n, V, E, on, first: start(V, .6, .6), list, rows, s, fv };
}

/** Evidence for leaving the song at each bar, learned from where the DJ's own exit cues sit. */
export function exitRows({ rows, s, fv, n }, bpm) {
  const m = Math.max(...s); return rows.map((x, k) => { const f = k - fv, q = (j) => j >= 0 && j < s.length ? Math.max(-8, s[j] - m) : -8; return [...x, f / 16, (f / 16) ** 2, +(f % 16 === 0), ...[8, 16, 24, 32, 40, 48, 56, 64].map((v) => +(f === v)), k * 240 / bpm / 60, (k * 240 / bpm / 60) ** 2, q(k), q(k - 8), q(k - 16), Math.max(...[...Array(24).keys()].map((i) => q(k - 4 - i))), (n - k) / 16, +(n - k < 8)]; });
}

export function analyse(L, R, W, progress = () => {}) {
  const F = features(L, R, (x) => progress(x * .7)), g = grid(F, W.grid); progress(.85);
  const B = beatFeatures(F, g); if (B.length < 64) throw new Error("SHORT");
  const d = downbeat(B, W.down), v = vocals(B, W.vocal, W.vocalBias); progress(.95);
  const h = hooks(B, v, d.offset, W.hook);
  const exits = []; if (h.rows) { const pr = soft(exitRows(h, g.bpm).map((x) => dot(x, W.exit))); for (const k of pr.map((_, i) => i).sort((x, y) => pr[y] - pr[x])) { if (k >= h.first + 8 && exits.every((x) => Math.abs(x.bar - k) > 1)) exits.push({ bar: k, p: pr[k] }); if (exits.length === 6) break; } }
  return { exits, bpm: g.bpm, phase: g.phase - .011, offset: d.offset, gridConf: g.conf, downConf: d.conf, steady: g.steady, vocal: v, hooks: h.list, firstVocal: h.first, firstSound: h.on ?? 0, bars: h.n };
}

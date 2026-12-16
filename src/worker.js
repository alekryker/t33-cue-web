import { analyse } from "./analysis.js?v=3";
const weights = fetch(new URL("./weights.json?v=3", import.meta.url)).then((r) => r.json());
onmessage = async ({ data: { id, L, R } }) => {
  try { const a = analyse(L, R, await weights, (p) => postMessage({ id, p })); postMessage({ id, a }); }
  catch (e) { postMessage({ id, e: e.message }); }
};

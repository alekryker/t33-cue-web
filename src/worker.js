import { analyse } from "./analysis.js";
const weights = fetch(new URL("./weights.json", import.meta.url)).then((r) => r.json());
onmessage = async ({ data: { id, L, R } }) => {
  try { const a = analyse(L, R, await weights, (p) => postMessage({ id, p })); postMessage({ id, a }); }
  catch (e) { postMessage({ id, e: e.message }); }
};

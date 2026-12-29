// Quitar fondo en el dispositivo: U²-Net "silueta" (Apache-2.0) con onnxruntime-web (wasm, sin red).
import * as ort from "onnxruntime-web/wasm";

const BASE = new URL("./", location.href).href;
const S = 320;
let sess: Promise<ort.InferenceSession> | null = null;
function session() {
  return (sess ??= (async () => {
    ort.env.wasm.wasmPaths = BASE + "ort/";
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.proxy = true; // inferencia en un Worker: la pantalla no se congela
    return ort.InferenceSession.create(BASE + "models/silueta.onnx", { executionProviders: ["wasm"], graphOptimizationLevel: "all" });
  })().catch((e) => { sess = null; throw e; }));
}

/** Probabilidad de "objeto principal" por píxel, a la resolución de `src` (Float32Array w*h, 0..1). */
export async function saliency(orig: HTMLCanvasElement): Promise<Float32Array> {
  const s = await session();
  // margen de 12% neutro: una prenda que toca el borde no se "extiende" al infinito
  const m = Math.round(Math.max(orig.width, orig.height) * 0.12);
  const src = document.createElement("canvas"); src.width = orig.width + 2 * m; src.height = orig.height + 2 * m;
  const pg = src.getContext("2d")!, ow = orig.width, oh = orig.height;
  pg.fillStyle = "#ffffff"; pg.fillRect(0, 0, src.width, src.height);
  pg.drawImage(orig, m, m);
  const c = document.createElement("canvas"); c.width = S; c.height = S;
  const g = c.getContext("2d", { willReadFrequently: true })!;
  g.imageSmoothingQuality = "high";
  g.drawImage(src, 0, 0, S, S);
  const d = g.getImageData(0, 0, S, S).data;
  const mean = [0.485, 0.456, 0.406], std = [0.229, 0.224, 0.225];
  const inp = new Float32Array(3 * S * S);
  for (let p = 0; p < S * S; p++) for (let k = 0; k < 3; k++) inp[k * S * S + p] = (d[p * 4 + k] / 255 - mean[k]) / std[k];
  const out = await s.run({ [s.inputNames[0]]: new ort.Tensor("float32", inp, [1, 3, S, S]) });
  const o = out[s.outputNames[0]].data as Float32Array;
  let mn = Infinity, mx = -Infinity;
  for (let i = 0; i < S * S; i++) { if (o[i] < mn) mn = o[i]; if (o[i] > mx) mx = o[i]; }
  const small = document.createElement("canvas"); small.width = S; small.height = S;
  const sg = small.getContext("2d")!;
  const id = sg.createImageData(S, S);
  for (let i = 0; i < S * S; i++) { const v = Math.round(((o[i] - mn) / (mx - mn || 1)) * 255); id.data[i * 4] = id.data[i * 4 + 1] = id.data[i * 4 + 2] = v; id.data[i * 4 + 3] = 255; }
  sg.putImageData(id, 0, 0);
  const W = src.width, H = src.height;
  const big = document.createElement("canvas"); big.width = W; big.height = H;
  const bg = big.getContext("2d", { willReadFrequently: true })!;
  bg.imageSmoothingQuality = "high";
  bg.drawImage(small, 0, 0, W, H);
  const bd = bg.getImageData(0, 0, W, H).data;
  const res = new Float32Array(ow * oh);
  for (let y = 0; y < oh; y++) for (let x = 0; x < ow; x++) res[y * ow + x] = bd[((y + m) * W + x + m) * 4] / 255;
  return res;
}

// On-device computer vision (MediaPipe): pose + silhouette segmentation for body measurements,
// face landmarks for face shape, multiclass segmentation for skin/hair color.
import { FilesetResolver, PoseLandmarker, FaceLandmarker, ImageSegmenter, type NormalizedLandmark } from "@mediapipe/tasks-vision";

const BASE = new URL("./", location.href).href;
let fileset: any;
let pose: PoseLandmarker | null = null;
let face: FaceLandmarker | null = null;
let seg: ImageSegmenter | null = null;

async function fs() {
  return (fileset ??= await FilesetResolver.forVisionTasks(BASE + "wasm"));
}
// GPU first, CPU fallback (some phones/WebViews lack WebGL2)
async function make<T>(fn: (delegate: "GPU" | "CPU") => Promise<T>): Promise<T> {
  try { return await fn("GPU"); } catch (e) { console.warn("GPU delegate failed, using CPU", e); return fn("CPU"); }
}
async function getPose() {
  const f = await fs();
  return (pose ??= await make((delegate) => PoseLandmarker.createFromOptions(f, {
    baseOptions: { modelAssetPath: BASE + "models/pose_landmarker_full.task", delegate },
    runningMode: "IMAGE",
    numPoses: 1,
    outputSegmentationMasks: true,
  })));
}
async function getFace() {
  const f = await fs();
  return (face ??= await make((delegate) => FaceLandmarker.createFromOptions(f, {
    baseOptions: { modelAssetPath: BASE + "models/face_landmarker.task", delegate },
    runningMode: "IMAGE",
    numFaces: 1,
  })));
}
async function getSeg() {
  const f = await fs();
  return (seg ??= await make((delegate) => ImageSegmenter.createFromOptions(f, {
    baseOptions: { modelAssetPath: BASE + "models/selfie_multiclass.tflite", delegate },
    runningMode: "IMAGE",
    outputCategoryMask: true,
    outputConfidenceMasks: false,
  })));
}

// ---------- image helpers ----------
export class ImageReadError extends Error {}
const READ_MSG = "No se pudo leer esta foto. Puede ser un formato no compatible (HEIC/HEIF) o Android ya no da acceso al archivo: vuelve a seleccionarla.";

/** Tipo real según los primeros bytes (la extensión o el MIME de Android no siempre son fiables). */
export function sniffType(b: Uint8Array): string {
  const s = (i: number, n: number) => String.fromCharCode(...b.slice(i, i + n));
  if (b[0] === 0xff && b[1] === 0xd8) return "image/jpeg";
  if (b[0] === 0x89 && s(1, 3) === "PNG") return "image/png";
  if (s(0, 4) === "RIFF" && s(8, 4) === "WEBP") return "image/webp";
  if (s(0, 3) === "GIF") return "image/gif";
  if (s(4, 4) === "ftyp") { const br = s(8, 4); if (/^(avif|avis)$/.test(br)) return "image/avif"; if (/^(heic|heix|hevc|hevx|heim|heis|mif1|msf1)$/.test(br)) return "image/heic"; }
  if (s(0, 2) === "BM") return "image/bmp";
  return "";
}

type Decoded = { src: CanvasImageSource; w: number; h: number; close: () => void };
/** createImageBitmap primero; si falla, <img> con object URL. Siempre libera lo que abre. */
async function decode(blob: Blob): Promise<Decoded> {
  try {
    const bmp = await createImageBitmap(blob, { imageOrientation: "from-image" } as any);
    return { src: bmp, w: bmp.width, h: bmp.height, close: () => bmp.close() };
  } catch {
    const url = URL.createObjectURL(blob);
    try {
      const im = new Image();
      im.decoding = "async";
      await new Promise<void>((res, rej) => { im.onload = () => res(); im.onerror = () => rej(new ImageReadError(READ_MSG)); im.src = url; });
      if (!im.naturalWidth) throw new ImageReadError(READ_MSG);
      return { src: im, w: im.naturalWidth, h: im.naturalHeight, close: () => {} };
    } finally { URL.revokeObjectURL(url); }
  }
}
function release(c: HTMLCanvasElement) { c.width = c.height = 0; }

async function drawScaled(blob: Blob, maxSide: number) {
  const d = await decode(blob);
  try {
    const k = Math.min(1, maxSide / Math.max(d.w, d.h));
    const w = Math.max(1, Math.round(d.w * k)), h = Math.max(1, Math.round(d.h * k));
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const g = c.getContext("2d")!; g.fillStyle = "#fff"; g.fillRect(0, 0, w, h); // PNG con transparencia -> fondo blanco
    g.imageSmoothingQuality = "high"; g.drawImage(d.src, 0, 0, w, h);
    return { c, w, h };
  } finally { d.close(); }
}

/**
 * Lee el archivo a memoria de inmediato (Android puede invalidar el acceso a fotos elegidas con el selector
 * si se leen minutos después), detecta su formato real y lo reduce a un JPEG liviano.
 * Se llama de a una foto para no acumular bitmaps decodificados.
 */
export async function normalizeFile(f: File, maxSide = 1600, quality = 0.92): Promise<File> {
  let buf: ArrayBuffer;
  try { buf = await f.arrayBuffer(); } catch { throw new ImageReadError(READ_MSG); }
  if (!buf.byteLength) throw new ImageReadError(READ_MSG);
  const type = sniffType(new Uint8Array(buf, 0, Math.min(32, buf.byteLength))) || f.type || "image/jpeg";
  const blob = new Blob([buf], { type });
  const { c } = await drawScaled(blob, maxSide);
  try {
    const out = await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new ImageReadError(READ_MSG))), "image/jpeg", quality));
    return new File([out], (f.name || "foto").replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" });
  } finally { release(c); }
}

export async function fileToImage(file: Blob, maxSide = 1280, quality = 0.85): Promise<{ url: string; w: number; h: number }> {
  const { c, w, h } = await drawScaled(file, maxSide);
  try { return { url: c.toDataURL("image/jpeg", quality), w, h }; } finally { release(c); }
}
export function loadImg(url: string): Promise<HTMLImageElement> {
  return new Promise((res, rej) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = rej;
    i.crossOrigin = "anonymous";
    i.src = url;
  });
}
export async function crop(url: string, box: { x: number; y: number; w: number; h: number }, pad = 0.04, maxSide = 900): Promise<string> {
  const img = await loadImg(url);
  const W = img.naturalWidth, H = img.naturalHeight;
  let x = Math.max(0, box.x - box.w * pad), y = Math.max(0, box.y - box.h * pad);
  let w = Math.min(W - x, box.w * (1 + 2 * pad)), h = Math.min(H - y, box.h * (1 + 2 * pad));
  if (w < 20 || h < 20) return url;
  const k = Math.min(1, maxSide / Math.max(w, h));
  const c = document.createElement("canvas");
  c.width = Math.round(w * k); c.height = Math.round(h * k);
  c.getContext("2d")!.drawImage(img, x, y, w, h, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.85);
}

// ---------- body ----------
export type BodyScan = {
  measures: Record<string, number>;
  ratios: Record<string, number>;
  shape: string;
  molde: string; // silhouette png with measurement lines
  quality: string[];
};

type SideInfo = { mask: Float32Array; mw: number; mh: number; top: number; bottom: number; lm?: NormalizedLandmark[] };

let MAXHALF = 1e9;
function rowRun(mask: Float32Array, mw: number, row: number, cx: number, thr = 0.5): [number, number] {
  const r = Math.max(0, Math.min(Math.round(row), (mask.length / mw) - 1)) * mw;
  let x = Math.round(cx);
  if (mask[r + x] < thr) {
    // search nearest body pixel
    let found = -1;
    for (let d = 1; d < mw / 4 && found < 0; d++) {
      if (x - d >= 0 && mask[r + x - d] >= thr) found = x - d;
      else if (x + d < mw && mask[r + x + d] >= thr) found = x + d;
    }
    if (found < 0) return [x, x];
    x = found;
  }
  let a = x, b = x;
  const lo = Math.max(0, cx - MAXHALF), hi = Math.min(mw - 1, cx + MAXHALF);
  while (a > lo && mask[r + a - 1] >= thr) a--;
  while (b < hi && mask[r + b + 1] >= thr) b++;
  return [a, b];
}
let CLAMPED = 0;
function bandWidth(mask: Float32Array, mw: number, y0: number, y1: number, cx: number, mode: "min" | "max" | "avg", maxHalf = 1e9) {
  MAXHALF = maxHalf;
  const ws: number[] = [];
  for (let y = Math.round(y0); y <= Math.round(y1); y++) {
    const [a, b] = rowRun(mask, mw, y, cx);
    if (b - a + 1 >= 2 * maxHalf - 1) CLAMPED++;
    ws.push(b - a + 1);
  }
  if (!ws.length) return 0;
  ws.sort((p, q) => p - q);
  if (mode === "min") return ws[Math.floor(ws.length * 0.1)];
  if (mode === "max") return ws[Math.floor(ws.length * 0.9)];
  return ws.reduce((s, v) => s + v, 0) / ws.length;
}
function extent(mask: Float32Array, mw: number, mh: number) {
  let top = -1, bottom = -1;
  for (let y = 0; y < mh && top < 0; y++) for (let x = 0; x < mw; x++) if (mask[y * mw + x] > 0.5) { top = y; break; }
  for (let y = mh - 1; y >= 0 && bottom < 0; y--) for (let x = 0; x < mw; x++) if (mask[y * mw + x] > 0.5) { bottom = y; break; }
  return { top, bottom };
}
// Keep only the scanned person: bbox from landmarks + connected component from the torso center.
function isolate(raw: Float32Array, mw: number, mh: number, lm: NormalizedLandmark[]) {
  const xs = lm.map((p) => p.x * mw), ys = lm.map((p) => p.y * mh);
  const shW = Math.abs(lm[11].x - lm[12].x) * mw;
  const x0 = Math.max(0, Math.min(...xs) - shW * 0.6), x1 = Math.min(mw - 1, Math.max(...xs) + shW * 0.6);
  const y0 = Math.max(0, Math.min(...ys) - shW * 0.9), y1 = Math.min(mh - 1, Math.max(...ys) + shW * 0.25);
  const out = new Float32Array(raw.length);
  const seedX = Math.round(((lm[11].x + lm[12].x + lm[23].x + lm[24].x) / 4) * mw);
  const seedY = Math.round(((lm[11].y + lm[12].y + lm[23].y + lm[24].y) / 4) * mh);
  const stack = [seedY * mw + seedX];
  const seen = new Uint8Array(raw.length);
  while (stack.length) {
    const i = stack.pop()!;
    if (seen[i]) continue;
    seen[i] = 1;
    const x = i % mw, y = (i / mw) | 0;
    if (x < x0 || x > x1 || y < y0 || y > y1 || raw[i] < 0.5) continue;
    out[i] = raw[i];
    stack.push(i - 1, i + 1, i - mw, i + mw);
  }
  return out;
}
async function runPose(url: string): Promise<SideInfo & { lm: NormalizedLandmark[] }> {
  const p = await getPose();
  const img = await loadImg(url);
  const r = p.detect(img);
  if (!r.landmarks?.length || !r.segmentationMasks?.length) throw new Error("No se detectó una persona de cuerpo completo en la foto.");
  const m = r.segmentationMasks[0];
  const raw = m.getAsFloat32Array().slice();
  const mw = m.width, mh = m.height;
  r.segmentationMasks.forEach((x) => x.close());
  const lm = r.landmarks[0];
  const mask = isolate(raw, mw, mh, lm);
  const { top, bottom } = extent(mask, mw, mh);
  return { mask, mw, mh, top, bottom, lm };
}

const ellipse = (w: number, d: number) => {
  const a = w / 2, b = d / 2;
  return Math.PI * (3 * (a + b) - Math.sqrt((3 * a + b) * (a + 3 * b)));
};

export async function scanBody(frontUrl: string, sideUrl: string | null, heightCm: number, sex: string): Promise<BodyScan & { moldeSide?: string }> {
  const q: string[] = [];
  const F = await runPose(frontUrl);
  const L = F.lm;
  const vis = (i: number) => (L[i]?.visibility ?? 1) > 0.5;
  const need = [0, 11, 12, 23, 24, 27, 28];
  if (!need.every(vis)) q.push("Algunos puntos (cabeza, hombros, caderas o tobillos) no son bien visibles: usa foto de cuerpo entero, buena luz y ropa ajustada.");
  const px = (lm: NormalizedLandmark) => ({ x: lm.x * F.mw, y: lm.y * F.mh });
  const sh = [px(L[11]), px(L[12])], hp = [px(L[23]), px(L[24])], an = [px(L[27]), px(L[28])], wr = [px(L[15]), px(L[16])];
  const heel = Math.max(px(L[29]).y, px(L[30]).y, px(L[31]).y, px(L[32]).y);
  const bottom = vis(31) || vis(32) ? Math.max(heel, Math.min(F.bottom, heel + (heel - F.top) * 0.02)) : F.bottom;
  const pxH = bottom - F.top;
  if (pxH < F.mh * 0.5) q.push("La persona ocupa poca altura en la foto; acércate o encuadra de cabeza a pies.");
  const cm = heightCm / pxH;
  const cx = (hp[0].x + hp[1].x) / 2;
  const shY = (sh[0].y + sh[1].y) / 2, hipY = (hp[0].y + hp[1].y) / 2, ankY = (an[0].y + an[1].y) / 2;
  const torso = hipY - shY;
  const J = Math.abs(sh[0].x - sh[1].x);
  CLAMPED = 0;
  const rows = {
    chest: [shY + torso * 0.18, shY + torso * 0.32],
    waist: [shY + torso * 0.55, shY + torso * 0.85],
    hip: [hipY + torso * 0.02, hipY + torso * 0.22],
  } as const;
  // clamp to anatomical maxima relative to shoulder-joint distance so arms touching the torso don't inflate widths
  const wChest = bandWidth(F.mask, F.mw, rows.chest[0], rows.chest[1], cx, "avg", J * 0.56) * cm;
  const wWaist = bandWidth(F.mask, F.mw, rows.waist[0], rows.waist[1], cx, "min", J * 0.54) * cm;
  const wHip = bandWidth(F.mask, F.mw, rows.hip[0], rows.hip[1], cx, "max", J * 0.66) * cm;
  const armsMerged = CLAMPED > 6;
  const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
  // shoulder landmarks sit on the joint; biacromial breadth ≈ joint distance * 1.12
  const shoulder = dist(sh[0], sh[1]) * cm * 1.12;
  if (armsMerged) q.push("Los brazos parecen pegados al torso; sepáralos un poco (pose en A) para medidas más precisas.");

  let dChest: number, dWaist: number, dHip: number, moldeSide: string | undefined;
  if (sideUrl) {
    const S = await runPose(sideUrl);
    const sH = S.bottom - S.top;
    const scm = heightCm / sH;
    const map = (y: number) => S.top + ((y - F.top) / pxH) * sH;
    const scx = S.lm ? ((S.lm[23].x + S.lm[24].x) / 2) * S.mw : S.mw / 2;
    dChest = bandWidth(S.mask, S.mw, map(rows.chest[0]), map(rows.chest[1]), scx, "max") * scm;
    dWaist = bandWidth(S.mask, S.mw, map(rows.waist[0]), map(rows.waist[1]), scx, "avg") * scm;
    dHip = bandWidth(S.mask, S.mw, map(rows.hip[0]), map(rows.hip[1]), scx, "max") * scm;
    moldeSide = drawMolde(S, [], scm);
  } else {
    q.push("Sin foto de perfil: los contornos (pecho/cintura/cadera) son estimados. Agrega la foto lateral para más precisión.");
    dChest = wChest * (sex === "mujer" ? 0.74 : 0.72);
    dWaist = wWaist * 0.78;
    dHip = wHip * 0.8;
  }
  const measures: Record<string, number> = {
    altura: heightCm,
    hombros: shoulder,
    pecho: ellipse(wChest, dChest),
    cintura: ellipse(wWaist, dWaist),
    cadera: ellipse(wHip, dHip),
    torso: torso * cm,
    entrepierna: (bottom - hipY) * cm * 0.9,
    brazo: (dist(sh[0], px(L[13])) + dist(px(L[13]), wr[0]) + dist(sh[1], px(L[14])) + dist(px(L[14]), wr[1])) / 2 * cm,
  };
  for (const k in measures) measures[k] = Math.round(measures[k] * 10) / 10;
  const ratios = {
    hombro_cadera: +(shoulder / (wHip || 1)).toFixed(2),
    cintura_cadera: +(measures.cintura / (measures.cadera || 1)).toFixed(2),
    pecho_cintura: +(measures.pecho / (measures.cintura || 1)).toFixed(2),
    piernas_altura: +(((bottom - hipY) * cm) / heightCm).toFixed(2),
    torso_piernas: +(torso / (ankY - hipY || 1)).toFixed(2),
  };
  const shape = classify(shoulder, wChest, wWaist, wHip);
  const molde = drawMolde(F, [
    { y: shY, label: `Hombros ${measures.hombros.toFixed(0)} cm` },
    { y: (rows.chest[0] + rows.chest[1]) / 2, label: `Pecho ${measures.pecho.toFixed(0)} cm` },
    { y: (rows.waist[0] + rows.waist[1]) / 2, label: `Cintura ${measures.cintura.toFixed(0)} cm` },
    { y: (rows.hip[0] + rows.hip[1]) / 2, label: `Cadera ${measures.cadera.toFixed(0)} cm` },
  ], cm, L);
  return { measures, ratios, shape, molde, moldeSide, quality: q };
}

function classify(sh: number, ch: number, wa: number, hi: number) {
  const top = Math.max(sh * 0.9, ch);
  if (wa >= top * 0.95 && wa >= hi * 0.95) return "Oval (redondeado al centro)";
  if (top / hi > 1.08) return "Triángulo invertido (V)";
  if (hi / top > 1.08) return "Triángulo (pera)";
  if (wa / top < 0.78 && wa / hi < 0.78) return "Reloj de arena";
  return "Rectángulo (recto)";
}

function drawMolde(S: SideInfo, lines: { y: number; label: string }[], cm: number, lm?: NormalizedLandmark[]) {
  const c = document.createElement("canvas");
  c.width = S.mw; c.height = S.mh;
  const g = c.getContext("2d")!;
  const im = g.createImageData(S.mw, S.mh);
  for (let i = 0; i < S.mask.length; i++) {
    const v = S.mask[i];
    if (v > 0.5) {
      im.data[i * 4] = 201; im.data[i * 4 + 1] = 169; im.data[i * 4 + 2] = 110; im.data[i * 4 + 3] = Math.min(255, v * 255);
    }
  }
  g.putImageData(im, 0, 0);
  // edge glow
  g.globalCompositeOperation = "source-over";
  if (lm) {
    g.strokeStyle = "rgba(20,20,30,.55)"; g.lineWidth = Math.max(2, S.mw / 300);
    const P = (i: number) => [lm[i].x * S.mw, lm[i].y * S.mh];
    for (const [a, b] of [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28]]) {
      g.beginPath(); g.moveTo(...(P(a) as [number, number])); g.lineTo(...(P(b) as [number, number])); g.stroke();
    }
  }
  const fsz = Math.max(14, S.mw / 30);
  g.font = `600 ${fsz}px system-ui`;
  for (const l of lines) {
    g.strokeStyle = "#fff"; g.lineWidth = Math.max(1.5, S.mw / 500); g.setLineDash([8, 6]);
    g.beginPath(); g.moveTo(0, l.y); g.lineTo(S.mw, l.y); g.stroke(); g.setLineDash([]);
    g.fillStyle = "rgba(0,0,0,.6)";
    const tw = g.measureText(l.label).width;
    g.fillRect(6, l.y - fsz - 4, tw + 10, fsz + 6);
    g.fillStyle = "#fff"; g.fillText(l.label, 11, l.y - 6);
  }
  // crop to body
  const pad = Math.round(S.mh * 0.03);
  const t = Math.max(0, S.top - pad), b = Math.min(S.mh, S.bottom + pad);
  const out = document.createElement("canvas");
  out.width = S.mw; out.height = b - t;
  out.getContext("2d")!.drawImage(c, 0, t, S.mw, b - t, 0, 0, S.mw, b - t);
  void cm;
  return out.toDataURL("image/png");
}

// ---------- colors (skin / hair) ----------
const hex = (r: number, g: number, b: number) => "#" + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
export async function sampleColors(url: string): Promise<{ skinHex?: string; hairHex?: string }> {
  const s = await getSeg();
  const img = await loadImg(url);
  const r = s.segment(img);
  const m = r.categoryMask!;
  const cat = m.getAsUint8Array().slice();
  const mw = m.width, mh = m.height;
  r.close();
  const c = document.createElement("canvas");
  c.width = mw; c.height = mh;
  const g = c.getContext("2d")!;
  g.drawImage(img, 0, 0, mw, mh);
  const px = g.getImageData(0, 0, mw, mh).data;
  const acc: Record<number, number[]> = { 1: [0, 0, 0, 0], 3: [0, 0, 0, 0] };
  for (let i = 0; i < cat.length; i++) {
    const k = cat[i];
    if (k === 1 || k === 3) { acc[k][0] += px[i * 4]; acc[k][1] += px[i * 4 + 1]; acc[k][2] += px[i * 4 + 2]; acc[k][3]++; }
  }
  const avg = (a: number[]) => (a[3] > 50 ? hex(a[0] / a[3], a[1] / a[3], a[2] / a[3]) : undefined);
  return { hairHex: avg(acc[1]), skinHex: avg(acc[3]) };
}

// ---------- face ----------
export async function scanFace(url: string): Promise<{ metrics: Record<string, number>; shapeGuess: string; overlay: string }> {
  const f = await getFace();
  const img = await loadImg(url);
  const r = f.detect(img);
  if (!r.faceLandmarks?.length) throw new Error("No se detectó un rostro. Usa una foto frontal, sin lentes de sol y con el pelo despejado de la cara.");
  const L = r.faceLandmarks[0];
  const W = img.naturalWidth, H = img.naturalHeight;
  const p = (i: number) => ({ x: L[i].x * W, y: L[i].y * H });
  const d = (a: number, b: number) => Math.hypot(p(a).x - p(b).x, p(a).y - p(b).y);
  const faceLen = d(10, 152) * 1.08; // forehead landmark is below hairline
  const cheek = d(234, 454);
  const jaw = d(172, 397);
  const forehead = d(54, 284);
  const chinW = d(148, 377);
  const metrics = {
    largo_ancho: +(faceLen / cheek).toFixed(2),
    mandibula_pomulos: +(jaw / cheek).toFixed(2),
    frente_pomulos: +(forehead / cheek).toFixed(2),
    menton_mandibula: +(chinW / jaw).toFixed(2),
  };
  const { largo_ancho: lw, mandibula_pomulos: jc, frente_pomulos: fc } = metrics;
  let shapeGuess = "Ovalado";
  if (lw > 1.38) shapeGuess = "Alargado";
  else if (fc < 0.82 && jc < 0.8) shapeGuess = "Diamante";
  else if (fc > jc + 0.08 && jc < 0.82) shapeGuess = "Corazón";
  else if (lw < 1.1 && jc > 0.86) shapeGuess = "Cuadrado";
  else if (lw < 1.1) shapeGuess = "Redondo";
  else if (jc > 0.9) shapeGuess = "Rectangular";
  // overlay
  const c = document.createElement("canvas");
  c.width = W; c.height = H;
  const g = c.getContext("2d")!;
  g.drawImage(img, 0, 0);
  g.strokeStyle = "#c9a96e"; g.lineWidth = Math.max(2, W / 300);
  for (const [a, b] of [[10, 152], [234, 454], [172, 397], [54, 284]]) {
    g.beginPath(); g.moveTo(p(a).x, p(a).y); g.lineTo(p(b).x, p(b).y); g.stroke();
  }
  g.fillStyle = "rgba(240,220,170,.8)";
  for (let i = 0; i < L.length; i += 6) { g.beginPath(); g.arc(L[i].x * W, L[i].y * H, Math.max(1.2, W / 600), 0, 7); g.fill(); }
  return { metrics, shapeGuess, overlay: c.toDataURL("image/jpeg", 0.85) };
}

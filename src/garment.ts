// Procesado local de prendas: recorte, fondo blanco, centrado/escala y colores medidos.
const loadImg = (url: string) => new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });

export const isHex = (s: unknown): s is string => typeof s === "string" && /^#[0-9a-f]{6}$/i.test(s);
export function normHex(s: unknown): string | null {
  if (typeof s !== "string") return null;
  let h = s.trim().replace(/^#?/, "#").toLowerCase();
  if (/^#[0-9a-f]{3}$/.test(h)) h = "#" + [...h.slice(1)].map((c) => c + c).join("");
  return /^#[0-9a-f]{6}$/.test(h) ? h : null;
}
const toHex = (r: number, g: number, b: number) => "#" + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("");

const NAMES: [string, number, number, number][] = [
  ["Blanco", 245, 245, 245], ["Negro", 25, 25, 25], ["Gris", 128, 128, 128], ["Gris claro", 200, 200, 200], ["Gris oscuro", 70, 70, 70],
  ["Rojo", 200, 30, 40], ["Burdeo", 110, 20, 40], ["Rosado", 240, 150, 180], ["Naranja", 235, 120, 30], ["Amarillo", 240, 210, 50],
  ["Mostaza", 200, 160, 40], ["Verde", 50, 150, 70], ["Verde oliva", 100, 105, 50], ["Verde oscuro", 25, 80, 50], ["Verde menta", 160, 220, 190],
  ["Celeste", 140, 190, 235], ["Azul", 40, 90, 200], ["Azul marino", 25, 35, 90], ["Turquesa", 40, 170, 170], ["Morado", 120, 60, 160],
  ["Lila", 190, 160, 220], ["Beige", 220, 200, 165], ["Crema", 245, 235, 210], ["Café", 110, 70, 40], ["Camel", 190, 140, 80],
  ["Terracota", 190, 100, 70], ["Denim", 70, 100, 150], ["Denim claro", 150, 175, 205],
];
export function colorName(hex: string): string {
  const h = normHex(hex) || "#808080";
  const r = parseInt(h.slice(1, 3), 16), g = parseInt(h.slice(3, 5), 16), b = parseInt(h.slice(5, 7), 16);
  let best = NAMES[0], bd = 1e9;
  for (const n of NAMES) { const d = (n[1] - r) ** 2 + (n[2] - g) ** 2 + (n[3] - b) ** 2; if (d < bd) { bd = d; best = n; } }
  return best[0];
}

/** Mezcla colores medidos con los de la IA: hex siempre válido; conserva nombres de la IA si coinciden. */
export function mergeColors(measured: { name: string; hex: string }[], ai: { name?: string; hex?: string }[] = []) {
  const aiOk = ai.map((c) => ({ name: String(c?.name || ""), hex: normHex(c?.hex) })).filter((c) => c.hex) as { name: string; hex: string }[];
  if (!measured.length) return aiOk.length ? aiOk : [{ name: "Sin definir", hex: "#808080" }];
  const dist = (a: string, b: string) => { const p = (h: string, i: number) => parseInt(h.slice(i, i + 2), 16); return Math.hypot(p(a, 1) - p(b, 1), p(a, 3) - p(b, 3), p(a, 5) - p(b, 5)); };
  return measured.map((m) => {
    const near = aiOk.find((a) => dist(a.hex, m.hex) < 90 && a.name);
    return { name: near?.name || m.name, hex: m.hex };
  });
}

/** Componente conectado de la máscara más relevante (grande y cercano al centro); rellena huecos. */
function mainComponent(m: Uint8Array, W: number, H: number): Uint8Array {
  const lab = new Int32Array(W * H), q = new Int32Array(W * H);
  let best = 0, bestScore = 0, id = 0;
  const sizes: number[] = [0], cx = W / 2, cy = H / 2;
  for (let s = 0; s < W * H; s++) {
    if (!m[s] || lab[s]) continue;
    id++; let qh = 0, qt = 0, n = 0, sx = 0, sy = 0; q[qt++] = s; lab[s] = id;
    while (qh < qt) {
      const p = q[qh++], x = p % W, y = (p / W) | 0; n++; sx += x; sy += y;
      if (x > 0 && m[p - 1] && !lab[p - 1]) { lab[p - 1] = id; q[qt++] = p - 1; }
      if (x < W - 1 && m[p + 1] && !lab[p + 1]) { lab[p + 1] = id; q[qt++] = p + 1; }
      if (y > 0 && m[p - W] && !lab[p - W]) { lab[p - W] = id; q[qt++] = p - W; }
      if (y < H - 1 && m[p + W] && !lab[p + W]) { lab[p + W] = id; q[qt++] = p + W; }
    }
    sizes.push(n);
    const dist = Math.hypot(sx / n - cx, sy / n - cy) / Math.hypot(cx, cy);
    const score = n * (1 - 0.5 * dist);
    if (score > bestScore) { bestScore = score; best = id; }
  }
  const out = new Uint8Array(W * H);
  if (!best) return out;
  for (let p = 0; p < W * H; p++) if (lab[p] === best) out[p] = 1;
  // rellenar huecos: fondo conectado a los bordes; lo demás pasa a prenda
  const bgm = new Uint8Array(W * H); let qh = 0, qt = 0;
  const seed = (p: number) => { if (!out[p] && !bgm[p]) { bgm[p] = 1; q[qt++] = p; } };
  for (let x = 0; x < W; x++) { seed(x); seed((H - 1) * W + x); }
  for (let y = 0; y < H; y++) { seed(y * W); seed(y * W + W - 1); }
  while (qh < qt) { const p = q[qh++], x = p % W; if (x > 0) seed(p - 1); if (x < W - 1) seed(p + 1); if (p >= W) seed(p - W); if (p < W * (H - 1)) seed(p + W); }
  for (let p = 0; p < W * H; p++) if (!bgm[p]) out[p] = 1;
  return out;
}

export type Cleaned = { url: string; colors: { name: string; hex: string }[]; segmented: boolean };

/**
 * Segmenta la prenda con un modelo en el dispositivo, la deja sobre fondo blanco puro, recortada,
 * centrada y escalada a un lienzo cuadrado (sin sobre-ampliar), y mide los colores SOLO con la máscara.
 * Si el modelo falla o la máscara no es creíble, conserva el recorte original sin tocar píxeles.
 */
export async function cleanGarment(url: string, opts: { size?: number; pad?: number; maxSrc?: number } = {}): Promise<Cleaned> {
  const size = opts.size ?? 1000, pad = opts.pad ?? 0.07;
  const im = await loadImg(url);
  const ks = Math.min(1, (opts.maxSrc ?? 1600) / Math.max(im.naturalWidth, im.naturalHeight));
  const W = Math.round(im.naturalWidth * ks), H = Math.round(im.naturalHeight * ks);
  const src = document.createElement("canvas"); src.width = W; src.height = H;
  const sg = src.getContext("2d", { willReadFrequently: true })!;
  sg.drawImage(im, 0, 0, W, H);
  const px = sg.getImageData(0, 0, W, H).data;

  let alpha: Float32Array | null = null, x0 = 0, y0 = 0, x1 = W - 1, y1 = H - 1;
  try {
    const { saliency } = await import("./segment");
    const sal = await saliency(src);
    const bin = new Uint8Array(W * H);
    for (let p = 0; p < W * H; p++) bin[p] = sal[p] > 0.5 ? 1 : 0;
    const main = mainComponent(bin, W, H);
    let n = 0, mx0 = W, my0 = H, mx1 = 0, my1 = 0;
    for (let p = 0; p < W * H; p++) if (main[p]) { n++; const x = p % W, y = (p / W) | 0; if (x < mx0) mx0 = x; if (x > mx1) mx1 = x; if (y < my0) my0 = y; if (y > my1) my1 = y; }
    if (n / (W * H) > 0.04) {
      alpha = new Float32Array(W * H);
      // borde suave: probabilidad del modelo restringida a la zona de la máscara dilatada 1px
      for (let p = 0; p < W * H; p++) alpha[p] = main[p] ? 1 : 0;
      const soft = new Float32Array(W * H);
      for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) { const p = y * W + x; soft[p] = (alpha[p] * 4 + alpha[p - 1] + alpha[p + 1] + alpha[p - W] + alpha[p + W]) / 8; }
      for (let p = 0; p < W * H; p++) if (soft[p] > 0 || alpha[p]) alpha[p] = Math.max(soft[p], alpha[p] ? 0.6 : 0);
      x0 = mx0; y0 = my0; x1 = mx1; y1 = my1;
    }
  } catch (e) { console.warn("segmentación no disponible", e); }

  // colores: solo píxeles dentro de la máscara (erosionada); sin máscara, centro de la imagen
  const colors = measureColors(px, W, H, alpha);

  const out = document.createElement("canvas"); out.width = W; out.height = H;
  const od = out.getContext("2d")!.createImageData(W, H);
  for (let p = 0; p < W * H; p++) {
    const i = p * 4, a = alpha ? alpha[p] : 1;
    od.data[i] = px[i] * a + 255 * (1 - a); od.data[i + 1] = px[i + 1] * a + 255 * (1 - a); od.data[i + 2] = px[i + 2] * a + 255 * (1 - a); od.data[i + 3] = 255;
  }
  out.getContext("2d")!.putImageData(od, 0, 0);
  const cw = x1 - x0 + 1, ch = y1 - y0 + 1, inner = size * (1 - 2 * pad);
  const sc = Math.min(inner / cw, inner / ch, 1.6);
  const fin = document.createElement("canvas"); fin.width = size; fin.height = size;
  const f = fin.getContext("2d")!;
  f.fillStyle = "#fff"; f.fillRect(0, 0, size, size);
  f.imageSmoothingQuality = "high";
  f.drawImage(out, x0, y0, cw, ch, (size - cw * sc) / 2, (size - ch * sc) / 2, cw * sc, ch * sc);
  return { url: fin.toDataURL("image/jpeg", 0.93), colors, segmented: !!alpha };
}

function measureColors(px: Uint8ClampedArray, W: number, H: number, alpha: Float32Array | null, max = 3) {
  const bins = new Map<number, [number, number, number, number]>();
  let total = 0;
  const step = Math.max(1, Math.round(Math.sqrt((W * H) / 40000)));
  for (let y = 0; y < H; y += step) for (let x = 0; x < W; x += step) {
    const p = y * W + x;
    if (alpha) { if (alpha[p] < 1) continue; if (x < 2 || y < 2 || x >= W - 2 || y >= H - 2) continue; if (alpha[p - 2] < 1 || alpha[p + 2] < 1 || alpha[p - 2 * W] < 1 || alpha[p + 2 * W] < 1) continue; }
    else if (x < W * 0.25 || x > W * 0.75 || y < H * 0.25 || y > H * 0.75) continue;
    const i = p * 4, r = px[i], g = px[i + 1], b = px[i + 2];
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const e = bins.get(key) || [0, 0, 0, 0];
    e[0]++; e[1] += r; e[2] += g; e[3] += b; bins.set(key, e); total++;
  }
  if (!total) return [];
  const list = [...bins.values()].map((e) => ({ n: e[0], r: e[1] / e[0], g: e[2] / e[0], b: e[3] / e[0] })).sort((a, b) => b.n - a.n);
  const outc: { n: number; r: number; g: number; b: number }[] = [];
  for (const e of list) {
    const m = outc.find((o) => (o.r - e.r) ** 2 + (o.g - e.g) ** 2 + (o.b - e.b) ** 2 < 45 ** 2);
    if (m) { const t = m.n + e.n; m.r = (m.r * m.n + e.r * e.n) / t; m.g = (m.g * m.n + e.g * e.n) / t; m.b = (m.b * m.n + e.b * e.n) / t; m.n = t; } else outc.push({ ...e });
  }
  outc.sort((a, b) => b.n - a.n);
  return outc.filter((o, i) => i === 0 || o.n / total >= 0.15).slice(0, max).map((o) => { const hex = toHex(o.r, o.g, o.b); return { name: colorName(hex), hex }; });
}

/** Corrige/normaliza lo que devuelve la IA para que nunca rompa el guardado. */
export function sanitizeBox(b: any, w: number, h: number) {
  const n = (v: any) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  let x = Math.max(0, n(b?.x)), y = Math.max(0, n(b?.y)), bw = n(b?.w), bh = n(b?.h);
  if (bw < 8 || bh < 8) return { x: 0, y: 0, w, h };
  bw = Math.min(bw, w - x); bh = Math.min(bh, h - y);
  if (bw < 8 || bh < 8) return { x: 0, y: 0, w, h };
  return { x, y, w: bw, h: bh };
}

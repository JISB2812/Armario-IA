// Procesado local de prendas: recorte, fondo blanco, centrado/escala y colores medidos.
import { loadImg } from "./vision";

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

/** Colores dominantes (ignora blanco de fondo) por cuantización + fusión de cercanos. */
export async function dominantColors(url: string, max = 3): Promise<{ name: string; hex: string }[]> {
  const im = await loadImg(url);
  const k = 96 / Math.max(im.naturalWidth, im.naturalHeight);
  const w = Math.max(1, Math.round(im.naturalWidth * k)), h = Math.max(1, Math.round(im.naturalHeight * k));
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  const g = c.getContext("2d", { willReadFrequently: true })!;
  g.drawImage(im, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data;
  const bins = new Map<number, [number, number, number, number]>();
  let total = 0;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], gg = d[i + 1], b = d[i + 2];
    if (r > 242 && gg > 242 && b > 242) continue; // fondo blanco
    const key = ((r >> 4) << 8) | ((gg >> 4) << 4) | (b >> 4);
    const e = bins.get(key) || [0, 0, 0, 0];
    e[0]++; e[1] += r; e[2] += gg; e[3] += b; bins.set(key, e); total++;
  }
  if (!total) return [];
  const list = [...bins.values()].map((e) => ({ n: e[0], r: e[1] / e[0], g: e[2] / e[0], b: e[3] / e[0] })).sort((a, b) => b.n - a.n);
  const out: { n: number; r: number; g: number; b: number }[] = [];
  for (const e of list) {
    const m = out.find((o) => (o.r - e.r) ** 2 + (o.g - e.g) ** 2 + (o.b - e.b) ** 2 < 45 ** 2);
    if (m) { const t = m.n + e.n; m.r = (m.r * m.n + e.r * e.n) / t; m.g = (m.g * m.n + e.g * e.n) / t; m.b = (m.b * m.n + e.b * e.n) / t; m.n = t; }
    else out.push({ ...e });
  }
  out.sort((a, b) => b.n - a.n);
  return out.filter((o, i) => i === 0 || o.n / total >= 0.12).slice(0, max).map((o) => { const hex = toHex(o.r, o.g, o.b); return { name: colorName(hex), hex }; });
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

/**
 * Deja la prenda sobre fondo blanco puro: quita fondo conectado a los bordes (flood fill por color),
 * recorta al contenido y la centra/escala a un lienzo cuadrado sin perder resolución (máx. 1.6x).
 */
export async function cleanGarment(url: string, opts: { size?: number; pad?: number; maxSrc?: number } = {}): Promise<string> {
  const size = opts.size ?? 1000, pad = opts.pad ?? 0.07;
  const im = await loadImg(url);
  const ks = Math.min(1, (opts.maxSrc ?? 1600) / Math.max(im.naturalWidth, im.naturalHeight));
  const W = Math.round(im.naturalWidth * ks), H = Math.round(im.naturalHeight * ks);
  const src = document.createElement("canvas"); src.width = W; src.height = H;
  const sg = src.getContext("2d", { willReadFrequently: true })!;
  sg.drawImage(im, 0, 0, W, H);
  const img = sg.getImageData(0, 0, W, H), d = img.data;

  // color de fondo = mediana del borde
  const bs: number[][] = [[], [], []];
  const push = (x: number, y: number) => { const i = (y * W + x) * 4; bs[0].push(d[i]); bs[1].push(d[i + 1]); bs[2].push(d[i + 2]); };
  for (let x = 0; x < W; x += 2) { push(x, 0); push(x, H - 1); }
  for (let y = 0; y < H; y += 2) { push(0, y); push(W - 1, y); }
  const med = bs.map((a) => a.sort((p, q) => p - q)[a.length >> 1]);
  const spread = bs.map((a, c) => { const m = med[c]; return a.reduce((s, v) => s + Math.abs(v - m), 0) / a.length; });
  const tol = Math.min(70, 26 + (spread[0] + spread[1] + spread[2]) * 1.2);

  const mask = new Uint8Array(W * H); // 1 = fondo
  const q = new Int32Array(W * H); let qh = 0, qt = 0;
  const isBg = (p: number) => { const i = p * 4; return Math.hypot(d[i] - med[0], d[i + 1] - med[1], d[i + 2] - med[2]) < tol; };
  const seed = (p: number) => { if (!mask[p] && isBg(p)) { mask[p] = 1; q[qt++] = p; } };
  for (let x = 0; x < W; x++) { seed(x); seed((H - 1) * W + x); }
  for (let y = 0; y < H; y++) { seed(y * W); seed(y * W + W - 1); }
  while (qh < qt) {
    const p = q[qh++], x = p % W;
    if (x > 0) seed(p - 1); if (x < W - 1) seed(p + 1); if (p >= W) seed(p - W); if (p < W * (H - 1)) seed(p + W);
  }
  let fg = 0, x0 = W, y0 = H, x1 = 0, y1 = 0;
  for (let p = 0; p < W * H; p++) if (!mask[p]) { fg++; const x = p % W, y = (p / W) | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  const ratio = fg / (W * H);
  const ok = ratio > 0.06 && ratio < 0.97;
  if (!ok) { x0 = 0; y0 = 0; x1 = W - 1; y1 = H - 1; }

  // compone sobre blanco con borde suavizado (alpha por distancia al fondo cerca del borde de la máscara)
  const out = document.createElement("canvas"); out.width = W; out.height = H;
  const og = out.getContext("2d")!;
  const od = og.createImageData(W, H);
  for (let p = 0; p < W * H; p++) {
    const i = p * 4;
    let a = 1;
    if (ok && mask[p]) a = 0;
    else if (ok) {
      const x = p % W; let near = false;
      if ((x > 0 && mask[p - 1]) || (x < W - 1 && mask[p + 1]) || (p >= W && mask[p - W]) || (p < W * (H - 1) && mask[p + W])) near = true;
      if (near) { const dd = Math.hypot(d[i] - med[0], d[i + 1] - med[1], d[i + 2] - med[2]); a = Math.max(0.35, Math.min(1, (dd - tol * 0.6) / (tol * 0.8))); }
    }
    od.data[i] = d[i] * a + 255 * (1 - a); od.data[i + 1] = d[i + 1] * a + 255 * (1 - a); od.data[i + 2] = d[i + 2] * a + 255 * (1 - a); od.data[i + 3] = 255;
  }
  og.putImageData(od, 0, 0);

  const cw = x1 - x0 + 1, ch = y1 - y0 + 1;
  const inner = size * (1 - 2 * pad);
  const k = Math.min(inner / cw, inner / ch, 1.6 / ks); // sin sobre-ampliar
  const dw = cw * k * ks, dh = ch * k * ks;
  const fin = document.createElement("canvas"); fin.width = size; fin.height = size;
  const fg2 = fin.getContext("2d")!;
  fg2.fillStyle = "#fff"; fg2.fillRect(0, 0, size, size);
  fg2.imageSmoothingQuality = "high";
  const sc = Math.min(inner / cw, inner / ch, 1.6);
  fg2.drawImage(out, x0, y0, cw, ch, (size - cw * sc) / 2, (size - ch * sc) / 2, cw * sc, ch * sc);
  void dw; void dh;
  return fin.toDataURL("image/jpeg", 0.93);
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

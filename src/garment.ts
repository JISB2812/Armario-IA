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
  ["Terracota", 190, 100, 70], ["Denim", 70, 100, 150], ["Denim claro", 150, 175, 205], ["Taupe", 150, 135, 115], ["Arena", 215, 195, 160],
];
export function colorName(hex: string): string {
  const h = normHex(hex) || "#808080";
  const r = parseInt(h.slice(1, 3), 16), g = parseInt(h.slice(3, 5), 16), b = parseInt(h.slice(5, 7), 16);
  let best = NAMES[0], bd = 1e9;
  for (const n of NAMES) { const d = (n[1] - r) ** 2 + (n[2] - g) ** 2 + (n[3] - b) ** 2; if (d < bd) { bd = d; best = n; } }
  return best[0];
}

export const capitalize = (t: string) => { const x = t.trim(); return x ? x[0].toUpperCase() + x.slice(1).toLowerCase() : x; };

/** Mezcla colores medidos con los de la IA: hex válido, nombres capitalizados y sin duplicados. */
export function mergeColors(measured: { name: string; hex: string }[], ai: { name?: string; hex?: string }[] = []) {
  const aiOk = ai.map((c) => ({ name: capitalize(String(c?.name || "")), hex: normHex(c?.hex) })).filter((c) => c.hex) as { name: string; hex: string }[];
  const dedupe = (l: { name: string; hex: string }[]) => l.filter((c, i) => l.findIndex((o) => o.name.toLowerCase() === c.name.toLowerCase()) === i);
  if (!measured.length) return aiOk.length ? dedupe(aiOk) : [{ name: "Sin definir", hex: "#808080" }];
  const dist = (a: string, b: string) => { const p = (h: string, i: number) => parseInt(h.slice(i, i + 2), 16); return Math.hypot(p(a, 1) - p(b, 1), p(a, 3) - p(b, 3), p(a, 5) - p(b, 5)); };
  return dedupe(measured.map((m) => {
    const near = aiOk.find((a) => dist(a.hex, m.hex) < 60 && a.name);
    return { name: capitalize(near?.name || m.name), hex: m.hex };
  }));
}

/** Elimina marcas de agua de cámara (logo rojo tipo Leica + textos) rellenando con la textura vecina. */
export function removeWatermark(c: HTMLCanvasElement): boolean {
  const W = c.width, H = c.height, g = c.getContext("2d", { willReadFrequently: true })!;
  const d = g.getImageData(0, 0, W, H).data;
  const red = new Uint8Array(W * H);
  for (let p = 0; p < W * H; p++) { const r = d[p * 4], gg = d[p * 4 + 1], b = d[p * 4 + 2]; if (r > 170 && gg < 70 && b < 80 && r - gg > 110) red[p] = 1; }
  const seen = new Uint8Array(W * H), q = new Int32Array(W * H);
  let done = false;
  for (let s0 = 0; s0 < W * H; s0++) {
    if (!red[s0] || seen[s0]) continue;
    let qh = 0, qt = 0, n = 0, x0 = W, y0 = H, x1 = 0, y1 = 0; q[qt++] = s0; seen[s0] = 1;
    while (qh < qt) {
      const p = q[qh++], x = p % W, y = (p / W) | 0; n++;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (const nb of [p - 1, p + 1, p - W, p + W]) if (nb >= 0 && nb < W * H && red[nb] && !seen[nb] && Math.abs((nb % W) - x) <= 1) { seen[nb] = 1; q[qt++] = nb; }
    }
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1, mw = Math.max(W, H);
    if (bw < mw * 0.015 || bw > mw * 0.1 || Math.abs(bw - bh) > bw * 0.3 || n / (bw * bh) < 0.55) continue;
    let white = 0; // el logo lleva texto blanco dentro
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const i = (y * W + x) * 4; if (d[i] > 225 && d[i + 1] > 225 && d[i + 2] > 225) white++; }
    if (white < bw * bh * 0.012) continue;
    const bx0 = Math.max(0, Math.round(x0 + bw / 2 - bw * 3.8)), bx1 = Math.min(W, Math.round(x0 + bw / 2 + bw * 3.8));
    const by0 = Math.max(0, Math.round(y0 - bh * 0.8)), by1 = Math.min(H, Math.round(y1 + bh * 3.6));
    const hh = by1 - by0, ww = bx1 - bx0;
    const above = by0 - hh >= 0, srcY = above ? by0 - hh : by1;
    if (!above && by1 + hh > H) continue;
    // copia el parche vecino (espejado verticalmente) con borde difuminado
    const patch = g.getImageData(bx0, srcY, ww, hh), cur = g.getImageData(bx0, by0, ww, hh);
    const f = Math.max(4, Math.round(hh * 0.12));
    for (let y = 0; y < hh; y++) for (let x = 0; x < ww; x++) {
      const sy = above ? hh - 1 - y : hh - 1 - y, i = (y * ww + x) * 4, j = (sy * ww + x) * 4;
      const e = Math.min(1, Math.min(x, ww - 1 - x, y, hh - 1 - y) / f);
      for (let k = 0; k < 3; k++) cur.data[i + k] = patch.data[j + k] * e + cur.data[i + k] * (1 - e);
    }
    g.putImageData(cur, bx0, by0);
    done = true;
  }
  return done;
}

/**
 * Quita de la máscara restos de fondo en el borde: píxeles de la franja exterior cuyo color no aparece en el
 * núcleo de la prenda, solo si forman una región grande (así no se pierden puños o cuellos pequeños).
 */
export function refineBand(m: Uint8Array, px: Uint8ClampedArray, W: number, H: number): Uint8Array {
  const N = W * H, dist = new Float32Array(N);
  for (let p = 0; p < N; p++) dist[p] = m[p] ? 1e6 : 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const p = y * W + x; if (!m[p]) continue; let v = dist[p]; if (x > 0) v = Math.min(v, dist[p - 1] + 1); if (y > 0) v = Math.min(v, dist[p - W] + 1); if (x === 0 || y === 0) v = Math.min(v, 1); dist[p] = v; }
  for (let y = H - 1; y >= 0; y--) for (let x = W - 1; x >= 0; x--) { const p = y * W + x; if (!m[p]) continue; let v = dist[p]; if (x < W - 1) v = Math.min(v, dist[p + 1] + 1); if (y < H - 1) v = Math.min(v, dist[p + W] + 1); if (x === W - 1 || y === H - 1) v = Math.min(v, 1); dist[p] = v; }
  let maxD = 0; for (let p = 0; p < N; p++) if (dist[p] < 1e6 && dist[p] > maxD) maxD = dist[p];
  const core = Math.max(6, maxD * 0.45), band = Math.max(4, maxD * 0.5);
  const bins = new Map<number, number>();
  const key = (i: number) => ((px[i] >> 4) << 8) | ((px[i + 1] >> 4) << 4) | (px[i + 2] >> 4);
  let nc = 0;
  for (let p = 0; p < N; p += 3) if (m[p] && dist[p] >= core) { const k = key(p * 4); bins.set(k, (bins.get(k) || 0) + 1); nc++; }
  if (nc < 200) return m;
  const known = [...bins.entries()].filter(([, c]) => c / nc > 0.002).map(([k]) => [(k >> 8) * 16 + 8, ((k >> 4) & 15) * 16 + 8, (k & 15) * 16 + 8]);
  const cand = new Uint8Array(N); let area = 0;
  for (let p = 0; p < N; p++) {
    if (!m[p] || dist[p] >= band) continue; area++;
    const i = p * 4; let ok = false;
    for (const c of known) if ((c[0] - px[i]) ** 2 + (c[1] - px[i + 1]) ** 2 + (c[2] - px[i + 2]) ** 2 < 56 * 56) { ok = true; break; }
    if (!ok) cand[p] = 1;
  }
  // solo regiones grandes de "color ajeno"
  const lab = new Uint8Array(N), q = new Int32Array(N), out = Uint8Array.from(m);
  let total = 0; for (let p = 0; p < N; p++) if (m[p]) total++;
  for (let s0 = 0; s0 < N; s0++) {
    if (!cand[s0] || lab[s0]) continue;
    let qh = 0, qt = 0; q[qt++] = s0; lab[s0] = 1;
    while (qh < qt) { const p = q[qh++], x = p % W; for (const nb of [x > 0 ? p - 1 : -1, x < W - 1 ? p + 1 : -1, p - W, p + W]) if (nb >= 0 && nb < N && cand[nb] && !lab[nb]) { lab[nb] = 1; q[qt++] = nb; } }
    if (qt > total * 0.015) for (let k = 0; k < qt; k++) out[q[k]] = 0;
  }
  void area;
  // si "limpiar" se llevaría casi toda la prenda, la máscara original era mejor
  let left = 0; for (let p = 0; p < N; p++) if (out[p]) left++;
  return left < total * 0.6 ? m : out;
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

export type Cleaned = { url: string; orig: string; colors: { name: string; hex: string }[]; segmented: boolean };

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
  try { removeWatermark(src); } catch (e) { console.warn("marca de agua", e); }
  const px = sg.getImageData(0, 0, W, H).data;

  let alpha: Float32Array | null = null, x0 = 0, y0 = 0, x1 = W - 1, y1 = H - 1;
  try {
    const { saliency } = await import("./segment");
    const sal = await saliency(src);
    const bin = new Uint8Array(W * H);
    for (let p = 0; p < W * H; p++) bin[p] = sal[p] > 0.5 ? 1 : 0;
    const main = refineBand(mainComponent(bin, W, H), px, W, H);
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
  // foto original (con marca de agua ya retirada), sin tocar el fondo, para poder alternar
  const ko = Math.min(1, 1200 / Math.max(W, H));
  const oc = document.createElement("canvas"); oc.width = Math.round(W * ko); oc.height = Math.round(H * ko);
  const og = oc.getContext("2d")!; og.imageSmoothingQuality = "high"; og.drawImage(src, 0, 0, oc.width, oc.height);
  const orig = oc.toDataURL("image/jpeg", 0.88); oc.width = oc.height = 0;
  return { url: fin.toDataURL("image/jpeg", 0.93), orig, colors, segmented: !!alpha };
}

type Rgb = { r: number; g: number; b: number };
function hsl({ r, g, b }: Rgb) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  const sat = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  let h = 0;
  if (d) h = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: h * 60, s: sat, l };
}
/** Mismo tono: cercanos en RGB, o mismo matiz/saturación con distinta luminosidad (sombras y pliegues). */
function sameTone(a: Rgb, b: Rgb) {
  if ((a.r - b.r) ** 2 + (a.g - b.g) ** 2 + (a.b - b.b) ** 2 < 60 ** 2) return true;
  const x = hsl(a), y = hsl(b);
  if (x.l < 0.16 || y.l < 0.16 || x.l > 0.92 || y.l > 0.92) return x.l < 0.16 && y.l < 0.16;
  const dh = Math.min(Math.abs(x.h - y.h), 360 - Math.abs(x.h - y.h));
  const neutral = x.s < 0.12 && y.s < 0.12;
  return Math.abs(x.l - y.l) < 0.3 && Math.abs(x.s - y.s) < 0.25 && (neutral || (dh < 22 && x.s > 0.12 && y.s > 0.12));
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
    const m = outc.find((o) => sameTone(o, e));
    if (m) { const t = m.n + e.n; m.r = (m.r * m.n + e.r * e.n) / t; m.g = (m.g * m.n + e.g * e.n) / t; m.b = (m.b * m.n + e.b * e.n) / t; m.n = t; } else outc.push({ ...e });
  }
  // segunda pasada: fusiona tonos que quedaron separados tras promediar
  for (let a = 0; a < outc.length; a++) for (let b = outc.length - 1; b > a; b--) if (sameTone(outc[a], outc[b])) { const x = outc[a], y = outc[b], t = x.n + y.n; x.r = (x.r * x.n + y.r * y.n) / t; x.g = (x.g * x.n + y.g * y.n) / t; x.b = (x.b * x.n + y.b * y.n) / t; x.n = t; outc.splice(b, 1); }
  outc.sort((a, b) => b.n - a.n);
  const seenN = new Set<string>();
  return outc.filter((o, i) => i === 0 || o.n / total >= 0.18).map((o) => { const hex = toHex(o.r, o.g, o.b); return { n: o.n, hex, name: colorName(hex) }; }).filter((o) => !seenN.has(o.name) && seenN.add(o.name)).slice(0, max).map((o) => ({ name: o.name, hex: o.hex }));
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

/** Avisos locales sobre la foto (oscura, quemada, borrosa). Barato: trabaja sobre una miniatura. */
export async function photoQuality(url: string): Promise<string[]> {
  const im = await loadImg(url);
  const k = 320 / Math.max(im.naturalWidth, im.naturalHeight), w = Math.max(8, Math.round(im.naturalWidth * Math.min(1, k))), h = Math.max(8, Math.round(im.naturalHeight * Math.min(1, k)));
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  const g = c.getContext("2d", { willReadFrequently: true })!; g.drawImage(im, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data, L = new Float32Array(w * h);
  let sum = 0;
  for (let p = 0; p < w * h; p++) { L[p] = 0.299 * d[p * 4] + 0.587 * d[p * 4 + 1] + 0.114 * d[p * 4 + 2]; sum += L[p]; }
  const mean = sum / (w * h);
  let lap = 0, n = 0;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const p = y * w + x, v = 4 * L[p] - L[p - 1] - L[p + 1] - L[p - w] - L[p + w]; lap += v * v; n++; }
  c.width = c.height = 0;
  const out: string[] = [];
  if (mean < 55) out.push("foto oscura");
  if (mean > 215) out.push("foto muy clara");
  if (lap / n < 35) out.push("foto borrosa");
  return out;
}

/** ¿Ya existe una prenda parecida? Misma categoría, color cercano y subtipo/nombre similar. */
export function findSimilar<T extends { category: string; subcategory?: string; name: string; colors?: { hex?: string }[] }>(cand: T, existing: T[]): T | undefined {
  const hexRgb = (h?: string) => { const x = normHex(h); return x ? [1, 3, 5].map((i) => parseInt(x.slice(i, i + 2), 16)) : null; };
  const tok = (t: string) => new Set(t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/[^a-z0-9]+/).filter((w) => w.length > 2));
  const a = hexRgb(cand.colors?.[0]?.hex), ta = tok(`${cand.name} ${cand.subcategory || ""}`);
  return existing.find((e) => {
    if (e.category !== cand.category) return false;
    const b = hexRgb(e.colors?.[0]?.hex);
    if (!a || !b || Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) > 55) return false;
    const tb = tok(`${e.name} ${e.subcategory || ""}`);
    const inter = [...ta].filter((w) => tb.has(w)).length, uni = new Set([...ta, ...tb]).size || 1;
    return inter / uni >= 0.5;
  });
}

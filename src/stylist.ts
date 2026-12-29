// Motor de estilismo local (gratis, sin IA): capas, color y reglas. Se usa para guiar a la IA, repararla y como respaldo.
import type { Item, Pref } from "./db";

export type Role = "base" | "mid" | "outer" | "bottom" | "dress" | "shoes" | "acc" | "bag" | "none";
const has = (t: string, re: RegExp) => re.test(t);
const text = (i: Pick<Item, "name" | "subcategory" | "material">) => `${i.name} ${i.subcategory} ${i.material}`.toLowerCase();

/** Rol de capa de una prenda: base (piel), mid (sobre la base), outer (abrigo). */
export function layerRole(i: Item): Role {
  const t = text(i);
  // la ficha de la prenda (campo layer, editable) manda sobre las palabras del nombre
  if (i.layer && (i.category === "top" || i.category === "outerwear")) return i.layer === "media" ? "mid" : i.layer === "exterior" ? "outer" : "base";
  switch (i.category) {
    case "bottom": return "bottom";
    case "dress": return "dress";
    case "shoes": return "shoes";
    case "accessory": return "acc";
    case "bag": return "bag";
    case "outerwear": return has(t, /cardigan|cárdigan|chaleco|overshirt|sobrecamisa|kimono|chaqueta liviana|bomber|jean|denim|tipo camisa/) && !has(t, /parka|abrigo|plumas|puffer|sobretodo|trench/) ? "mid" : "outer";
    case "top":
      if (has(t, /camisa|cárdigan|cardigan|sweater|suéter|sueter|chompa|jersey|poler[oó]n|hoodie|canguro|buzo|sudadera|chaleco|tejido|lana|polar|overshirt/) && !has(t, /camiseta|polera b[aá]sica/)) return "mid";
      return "base";
    default: return "none";
  }
}

/** ¿Puede ir ABIERTA sobre otra prenda (camisa de lino, overshirt, cárdigan, chaqueta liviana)? */
export function canWearOpen(i: Item): boolean {
  const t = text(i);
  if (i.category === "outerwear") return has(t, /bomber|jean|denim|overshirt|sobrecamisa|cárdigan|cardigan|kimono|liviana|blazer|chaleco/);
  if (i.category !== "top") return false;
  return has(t, /camisa|overshirt|cárdigan|cardigan|kimono|chaleco|franela|lino|poler[oó]n con cierre|zip/) && !has(t, /camiseta|polera|blusa de tirantes/);
}

/** Camisas/prendas muy livianas (lino, algodón fino) que se abren sobre una polera con calor suave. */
export const isLight = (i: Item) => has(text(i), /lino|linen|gasa|seda|viscosa|chambray|popelina|verano|liviana/);
export const isWarm = (i: Item) => has(text(i), /lana|polar|plumas|puffer|parka|sherpa|abrigo|corderoy|tejido grueso|punto|térmic|termic/);

// ---------- color ----------
export type Hsl = { h: number; s: number; l: number };
export function hexToHsl(hex: string): Hsl {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || "");
  if (!m) return { h: 0, s: 0, l: 0.5 };
  const n = parseInt(m[1], 16), r = (n >> 16) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  let h = 0;
  if (d) h = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: h * 60, s, l };
}
export const isNeutral = (c: Hsl) => c.s < 0.16 || c.l < 0.1 || c.l > 0.93;
const NEUTRAL_NAMES = /blanco|negro|gris|beige|crema|arena|taupe|camel|café|marino|denim|hueso|caqui|khaki/i;
const hueDist = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
const mainColor = (i: Item) => i.colors[0]?.hex || "#808080";

/** Armonía 0-10 de un conjunto de colores dominantes (uno por prenda). */
export function colorHarmony(hexes: string[]): { score: number; note: string } {
  const cs = hexes.map(hexToHsl);
  const chroma = cs.filter((c) => !isNeutral(c));
  if (!chroma.length) return { score: 8, note: "paleta neutra (siempre combina)" };
  let score = 7, note = "neutros con un color de acento";
  const hues: number[] = [];
  for (const c of chroma) if (!hues.some((h) => hueDist(h, c.h) < 25)) hues.push(c.h);
  if (hues.length === 1) { score = 9; note = "monocromático: un solo matiz en distintos tonos"; }
  else if (hues.length === 2) {
    const d = hueDist(hues[0], hues[1]);
    if (d < 60) { score = 8; note = "colores análogos (vecinos en el círculo cromático)"; }
    else if (d > 150) { score = 8; note = "colores complementarios"; }
    else if (d >= 90 && d <= 130) { score = 5; note = "contraste fuerte, funciona mejor con neutros en medio"; }
    else score = 6;
  } else if (hues.length === 3) { score = 5; note = "tres matices: mejor suavizar uno con un neutro"; }
  else { score = 2; note = "demasiados colores distintos"; }
  // saturados fuertes a la vez (dos prendas muy vivas) cansan
  const loud = chroma.filter((c) => c.s > 0.6 && c.l > 0.3 && c.l < 0.7).length;
  if (loud >= 2 && hues.length >= 2) score -= 2;
  // rojo + rosa / naranja + rosado: choque clásico
  const hasRed = chroma.some((c) => (c.h < 15 || c.h > 345) && c.s > 0.5), hasPink = chroma.some((c) => c.h > 300 && c.h <= 345 && c.l > 0.6);
  const hasOrange = chroma.some((c) => c.h >= 15 && c.h < 40 && c.s > 0.6);
  if ((hasRed && hasPink) || (hasOrange && hasPink)) { score = Math.min(score - 2, 5); note = "rojo/naranja con rosado suele chocar"; }
  return { score: Math.max(0, Math.min(10, score)), note };
}

export type StylePrefs = { favColors: string[]; avoidColors: string[]; layering: "poco" | "normal" | "capas"; boldness: "clasico" | "equilibrado" | "atrevido" };
export function stylePrefs(p?: Partial<Pref> | null): StylePrefs {
  const arr = (v: unknown) => (Array.isArray(v) ? v.map((x) => String(x).toLowerCase().trim()).filter(Boolean) : []);
  return { favColors: arr(p?.favColors), avoidColors: arr(p?.avoidColors), layering: p?.layering === "poco" || p?.layering === "capas" ? p.layering : "normal", boldness: p?.boldness === "clasico" || p?.boldness === "atrevido" ? p.boldness : "equilibrado" };
}
const itemHas = (i: Item, names: string[]) => names.length > 0 && i.colors.some((c) => names.some((n) => c.name.toLowerCase().includes(n) || n.includes(c.name.toLowerCase())));

// ---------- clima ----------
export type Climate = { temp: number | null; rain: boolean; cold: boolean; warm: boolean };
/** Extrae temperatura y lluvia del texto de clima ("14°C ahora (sensación 12°C), lluvia… prob. lluvia 60%"). */
export function parseWeather(w: string): Climate {
  const t = /(-?\d{1,2})\s*°\s*C?\s*ahora/i.exec(w || "") || /(-?\d{1,2})\s*°/.exec(w || "");
  const feels = /sensaci[oó]n\s*(-?\d{1,2})/i.exec(w || "");
  const temp = feels ? Number(feels[1]) : t ? Number(t[1]) : null;
  const pr = /prob\.? lluvia\s*(\d{1,3})/i.exec(w || "");
  const rain = /lluvia|chubasco|tormenta|nieve/i.test(w || "") && !/prob\.? lluvia\s*0/i.test(w || "") || (pr ? Number(pr[1]) >= 50 : false);
  return { temp, rain, cold: temp !== null && temp < 13, warm: temp !== null && temp >= 22 };
}
/** Cuántas capas encima de la base conviene según la temperatura. */
export function layerTarget(c: Climate, pref: StylePrefs): number {
  let n = c.temp === null ? 1 : c.temp >= 24 ? 0 : c.temp >= 19 ? 1 : c.temp >= 12 ? 2 : 3;
  if (pref.layering === "poco") n = Math.max(0, n - 1);
  if (pref.layering === "capas") n = Math.min(3, n + (c.temp !== null && c.temp >= 26 ? 0 : 1));
  return n;
}

// ---------- reglas de outfit ----------
const SLOT_ORDER: Role[] = ["outer", "mid", "base", "dress", "bottom", "shoes", "acc", "bag", "none"];
export const sortByLayer = (items: Item[]) => [...items].sort((a, b) => SLOT_ORDER.indexOf(layerRole(a)) - SLOT_ORDER.indexOf(layerRole(b)));

export type Check = { ok: boolean; issues: string[]; harmony: { score: number; note: string }; open: string[] };
/** Evalúa un outfit: completitud, capas coherentes, color, formalidad y estampados. `open` = ids que van abiertos. */
export function checkOutfit(items: Item[], pref: StylePrefs = stylePrefs(), cl: Climate = { temp: null, rain: false, cold: false, warm: false }): Check {
  const issues: string[] = [], by = (r: Role) => items.filter((i) => layerRole(i) === r);
  const base = by("base"), mid = by("mid"), outer = by("outer"), bottom = by("bottom"), dress = by("dress"), shoes = by("shoes");
  if (!dress.length && !bottom.length) issues.push("falta la parte de abajo");
  if (dress.length && (bottom.length || base.length)) issues.push("el vestido no lleva parte de abajo/polera (salvo capa debajo si es muy liviano)");
  if (!dress.length && !base.length && !mid.length) issues.push("falta la parte de arriba");
  if (bottom.length > 1) issues.push("dos prendas de abajo");
  if (shoes.length > 1) issues.push("dos pares de calzado");
  if (outer.length > 1) issues.push("dos abrigos a la vez");
  if (mid.length > 2) issues.push("demasiadas capas intermedias");
  // una camisa/mid sin base solo es válida si va cerrada; con base, la camisa puede ir abierta
  const open: string[] = [];
  const layers = [...mid, ...outer];
  if (base.length && mid.length) { const m = mid.find(canWearOpen); if (m && (cl.temp === null || cl.temp >= 14 || isLight(m))) open.push(m.id); }
  if (base.length && outer.length && !open.length && cl.temp !== null && cl.temp >= 14) { const o = outer.find(canWearOpen); if (o) open.push(o.id); }
  if (cl.cold && !layers.length) issues.push("hace frío y no hay abrigo ni capa");
  if (cl.warm && layers.some(isWarm)) issues.push("prenda muy abrigada para este calor");
  if (cl.rain && outer.length === 0 && !cl.warm) issues.push("hay lluvia: conviene una capa exterior");
  if (base.length > 1 && !mid.length) issues.push("dos poleras a la vez");
  const patterned = items.filter((i) => i.pattern && !/liso|sin patr|solid|ninguno|^-?$/i.test(i.pattern.trim()) && i.category !== "shoes" && i.category !== "accessory" && i.category !== "bag");
  if (patterned.length > 2) issues.push("demasiados estampados juntos");
  const forms = items.filter((i) => !["accessory", "bag"].includes(i.category)).map((i) => i.formality || 3);
  if (forms.length && Math.max(...forms) - Math.min(...forms) >= 3) issues.push("formalidades muy distintas (ej: deportivo con formal)");
  const wearing = items.filter((i) => !["acc", "bag"].includes(layerRole(i)) && i.category !== "accessory" && i.category !== "bag");
  if (wearing.some((i) => itemHas(i, pref.avoidColors))) issues.push("incluye un color que evitas");
  const harmony = colorHarmony(wearing.map(mainColor));
  if (harmony.score <= 3) issues.push("colores que chocan: " + harmony.note);
  return { ok: !issues.length, issues, harmony, open };
}

/** Puntuación 0-100 para ordenar candidatos. */
export function scoreOutfit(items: Item[], pref: StylePrefs, cl: Climate, now = Date.now()): number {
  const c = checkOutfit(items, pref, cl);
  let s = 50 + c.harmony.score * 3 - c.issues.length * 14;
  const wear = items.filter((i) => !["accessory", "bag"].includes(i.category));
  s += wear.filter((i) => itemHas(i, pref.favColors)).length * 4;
  s -= wear.filter((i) => itemHas(i, pref.avoidColors)).length * 18;
  s += items.filter((i) => i.favorite).length * 3;
  // rotación: premia lo poco usado/no usado en mucho tiempo
  s += wear.reduce((a, i) => a + (!i.lastWorn || now - i.lastWorn > 14 * 864e5 ? 2 : 0), 0);
  const layers = items.filter((i) => ["mid", "outer"].includes(layerRole(i))).length;
  const want = layerTarget(cl, pref);
  s -= Math.abs(layers - want) * 5;
  if (c.open.length && (pref.layering !== "poco")) s += 5; // capa abierta = look más armado
  if (pref.boldness === "atrevido") s += c.harmony.score >= 8 && wear.some((i) => !isNeutral(hexToHsl(mainColor(i)))) ? 4 : 0;
  if (pref.boldness === "clasico") s += wear.every((i) => isNeutral(hexToHsl(mainColor(i))) || NEUTRAL_NAMES.test(i.colors[0]?.name || "")) ? 4 : -2;
  return Math.max(0, Math.min(100, Math.round(s)));
}

export type Combo = { itemIds: string[]; open: string[]; score: number; check: Check };
const pick = <T,>(a: T[], n: number) => a.slice(0, n);

/** Genera combinaciones candidatas en el dispositivo (capas incluidas) y devuelve las mejores, variadas. */
export function buildCombos(all: Item[], opts: { weather?: string; pref?: Partial<Pref> | null; must?: Item[]; formality?: [number, number]; limit?: number; now?: number; anyUsage?: boolean } = {}): Combo[] {
  const pref = stylePrefs(opts.pref), cl = parseWeather(opts.weather || ""), now = opts.now ?? Date.now();
  const fits = (i: Item) => !opts.formality || (i.formality >= opts.formality[0] && i.formality <= opts.formality[1]);
  const ok = all.filter((i) => !["underwear", "sleepwear"].includes(i.category) && (opts.anyUsage || i.usage !== "casa") && fits(i));
  const R = (r: Role) => ok.filter((i) => layerRole(i) === r);
  const bases = pick(R("base"), 14), mids = [null, ...pick(R("mid"), 8)], outers = [null, ...pick(R("outer"), 6)];
  const bottoms = pick(R("bottom"), 14), shoes = [null, ...pick(R("shoes"), 6)], dresses = pick(R("dress"), 8);
  const must = opts.must || [];
  const out: Combo[] = [], seen = new Set<string>();
  const add = (parts: (Item | null)[]) => {
    const items = parts.filter(Boolean) as Item[];
    if (must.some((m) => !items.includes(m))) return;
    const key = items.map((i) => i.id).sort().join("+");
    if (seen.has(key)) return; seen.add(key);
    const check = checkOutfit(items, pref, cl);
    if (check.issues.some((x) => /dos |falta|no lleva|chocan|evitas|demasiad/.test(x))) return;
    out.push({ itemIds: sortByLayer(items).map((i) => i.id), open: check.open, score: scoreOutfit(items, pref, cl, now), check });
  };
  const target = layerTarget(cl, pref);
  for (const b of bottoms) for (const t of bases) for (const m of mids) for (const o of outers) {
    if ((m ? 1 : 0) + (o ? 1 : 0) > Math.min(2, target + 1)) continue;
    for (const s of shoes.slice(0, 4)) add([t, m, o, b, s]);
  }
  for (const d of dresses) for (const o of outers) for (const s of shoes) add([d, o, s]);
  out.sort((a, b) => b.score - a.score);
  // variedad: no repetir la misma prenda "ancla" más de 2 veces
  const used = new Map<string, number>(), res: Combo[] = [];
  for (const c of out) {
    const anchors = c.itemIds.filter((id) => { const it = all.find((x) => x.id === id); return it && ["base", "bottom", "dress"].includes(layerRole(it)); });
    if (anchors.some((a) => (used.get(a) || 0) >= 2)) continue;
    anchors.forEach((a) => used.set(a, (used.get(a) || 0) + 1));
    res.push(c);
    if (res.length >= (opts.limit ?? 8)) break;
  }
  return res;
}

/** Repara un outfit de la IA: quita duplicados de ranura, ordena capas y calcula qué va abierto. */
export function repairOutfit(ids: string[], byId: Map<string, Item>, pref: StylePrefs, cl: Climate) {
  const seenIds = [...new Set(ids)].map((id) => byId.get(id)).filter(Boolean) as Item[];
  const keep: Item[] = [], taken = new Map<Role, number>();
  const cap: Partial<Record<Role, number>> = { bottom: 1, shoes: 1, outer: 1, mid: 2, base: 1, dress: 1 };
  for (const i of sortByLayer(seenIds)) {
    const r = layerRole(i), n = taken.get(r) || 0;
    if (cap[r] !== undefined && n >= cap[r]!) continue;
    taken.set(r, n + 1); keep.push(i);
  }
  const check = checkOutfit(keep, pref, cl);
  return { itemIds: keep.map((i) => i.id), open: check.open, check, dropped: seenIds.length - keep.length };
}

/** Frase corta de capas para mostrar en la tarjeta ("Polera X debajo · Camisa Y abierta encima"). */
export function layerSummary(items: Item[], open: string[]): string {
  const base = items.filter((i) => layerRole(i) === "base"), layers = items.filter((i) => ["mid", "outer"].includes(layerRole(i)));
  if (!layers.length || !base.length) return "";
  const l = [...layers].reverse().map((i) => `${i.name}${open.includes(i.id) ? " (abierta)" : ""}`);
  return `${base[0].name} debajo · ${l.join(" + ")} encima`;
}

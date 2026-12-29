// Claude API layer. The API key is entered by the user and stored only on their device.
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { createLimiter, hashStr } from "./util";
import { stylePrefs, parseWeather, buildCombos, repairOutfit, layerSummary, layerTarget } from "./stylist";
import { settings, cacheGetAI, cachePutAI, all, getRec, type Item, type Outfit, type Body, type Face, type Pref } from "./db";

export const GEMINI_MODELS: [string, string][] = [
  ["gemini-3.8-flash", "Gemini 3.8 Flash (gratis, recomendado)"],
  ["gemini-4-hydrogen", "Gemini 4 Hydrogen (gratis, más nuevo)"],
  ["gemini-3.6-flash", "Gemini 3.6 Flash (gratis)"],
  ["gemini-3.5-flash-lite", "Gemini 3.5 Flash-Lite (gratis, más rápido y liviano)"],
];
const GEMINI_FALLBACK = ["gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"];

export const hasKey = () => {
  const s = settings();
  return s.provider === "claude" ? !!s.apiKey : !!s.geminiKey;
};

function claudeClient() {
  const s = settings();
  if (!s.apiKey) throw new Error("Falta tu API key de Anthropic. Ve a Ajustes.");
  return new Anthropic({ apiKey: s.apiKey, dangerouslyAllowBrowser: true, maxRetries: 2, timeout: 180_000 });
}

type Img = { url: string; w?: number; h?: number };
const parseData = (dataUrl: string) => {
  const m = /^data:(image\/[a-z]+);base64,(.*)$/.exec(dataUrl);
  if (!m) throw new Error("Imagen inválida");
  return { mime: m[1], data: m[2] };
};
const imgBlock = (dataUrl: string) => {
  const { mime, data } = parseData(dataUrl);
  return { type: "image" as const, source: { type: "base64" as const, media_type: mime as "image/jpeg", data } };
};

const SYSTEM = `Eres "Armario IA", estilista personal experto, asesor de imagen y barbero/peluquero profesional.
Respondes SIEMPRE en español neutro de Chile, con tono directo y concreto.
Principios: honestidad (si la foto no permite concluir algo, dilo), recomendaciones realistas y usables, explica el porqué en términos de proporciones, color, ocasión y clima.
Nunca hagas comentarios hirientes sobre el cuerpo; enfócate en lo que favorece.`;

class ApiError extends Error { status?: number }
async function askGemini<T extends z.ZodType>(schema: T, content: any[], system: string, timeoutMs = 0): Promise<z.infer<T>> {
  const t0 = Date.now();
  const s = settings();
  if (!s.geminiKey) throw new Error("Falta tu API key gratuita de Google. Ve a Ajustes.");
  const parts = content.map((c) => (c.type === "image" ? { inlineData: { mime_type: c.source.media_type, data: c.source.data } } : { text: c.text }));
  const js: any = z.toJSONSchema(schema as any);
  delete js.$schema;
  const clean = (o: any) => { if (o && typeof o === "object") { for (const k of ["minimum", "maximum"]) if (Math.abs(o[k]) >= Number.MAX_SAFE_INTEGER) delete o[k]; Object.values(o).forEach(clean); } };
  clean(js);
  const models = [s.geminiModel, ...GEMINI_FALLBACK].filter((m, i, a) => m && a.indexOf(m) === i);
  let last: ApiError | undefined;
  for (const model of models) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const left = timeoutMs ? timeoutMs - (Date.now() - t0) : 0;
      if (timeoutMs && left < 3000) throw Object.assign(new ApiError("La IA tardó demasiado."), { status: 408 });
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: "POST",
        signal: timeoutMs ? AbortSignal.timeout(left) : undefined,
        headers: { "content-type": "application/json", "x-goog-api-key": s.geminiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: "user", parts }],
          generationConfig: { responseMimeType: "application/json", responseJsonSchema: js, temperature: 0.8, ...(timeoutMs ? { thinkingConfig: { thinkingBudget: 0 } } : {}) },
        }),
      });
      if (res.ok) {
        const j = await res.json();
        const cand = j.candidates?.[0];
        const txt = cand?.content?.parts?.map((p: any) => p.text || "").join("") || "";
        if (!txt) {
          if (j.promptFeedback?.blockReason || cand?.finishReason === "SAFETY") throw new Error("Google bloqueó esta imagen/solicitud por sus filtros de seguridad. Prueba con otra foto.");
          last = Object.assign(new ApiError("Respuesta vacía de Gemini"), { status: 500 });
          continue;
        }
        try {
          return schema.parse(JSON.parse(txt));
        } catch (e) {
          last = Object.assign(new ApiError("Respuesta de la IA no válida, reintenta."), { status: 500 });
          console.warn(e, txt.slice(0, 300));
          continue;
        }
      }
      const body = await res.text();
      const err = Object.assign(new ApiError(`Gemini ${res.status}: ${body.slice(0, 200)}`), { status: res.status });
      last = err;
      if (res.status === 400 && /API key/i.test(body)) throw Object.assign(new ApiError("API key de Google inválida. Revísala en Ajustes."), { status: 401 });
      if (res.status === 401 || res.status === 403) throw Object.assign(new ApiError("API key de Google inválida o sin permiso. Revísala en Ajustes."), { status: 401 });
      if (res.status === 429) { await new Promise((r) => setTimeout(r, 1500)); break; } // try next model (separate quota)
      if (res.status === 404) break;
      if (res.status >= 500) { await new Promise((r) => setTimeout(r, 1500)); continue; }
      throw err;
    }
  }
  if (last?.status === 429) throw Object.assign(new ApiError("Se agotó la cuota gratuita de Google por ahora. Espera unos minutos (o hasta mañana) e intenta de nuevo."), { status: 429 });
  throw last || new Error("No se pudo contactar a Gemini");
}

const aiLimit = createLimiter(2);
const ask = <T extends z.ZodType>(schema: T, content: any[], effort: "low" | "medium" | "high" = "medium", extraSystem = "", timeoutMs = 0): Promise<z.infer<T>> => aiLimit(() => askNow(schema, content, effort, extraSystem, timeoutMs));
async function askNow<T extends z.ZodType>(schema: T, content: any[], effort: "low" | "medium" | "high" = "medium", extraSystem = "", timeoutMs = 0): Promise<z.infer<T>> {
  const s = settings();
  const system = SYSTEM + (extraSystem ? "\n\n" + extraSystem : "");
  if (s.provider !== "claude") return askGemini(schema, content, system, timeoutMs);
  const res = await claudeClient().beta.messages.parse({
    model: s.model || "claude-opus-5-5",
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system,
    messages: [{ role: "user", content }],
    output_config: { effort, format: betaZodOutputFormat(schema) },
  } as any, timeoutMs ? { timeout: timeoutMs, maxRetries: 0 } : undefined);
  if (res.stop_reason === "refusal") throw new Error("La IA no pudo procesar esta solicitud. Prueba con otra foto o descripción.");
  if (res.stop_reason === "max_tokens") throw new Error("Respuesta demasiado larga; intenta con menos prendas o más específico.");
  const out = (res as any).parsed_output;
  if (!out) throw new Error("Respuesta de la IA no válida, reintenta.");
  return out;
}

// ---------- context about the user (personalization / self-improvement) ----------
export async function userContext(): Promise<string> {
  const body = await getRec<Body>("profile", "body");
  const face = await getRec<Face>("profile", "face");
  const pref = await getRec<Pref>("profile", "pref");
  const outfits = await all<Outfit>("outfits");
  const rated = outfits.filter((o) => o.rating).slice(0, 25);
  const parts: string[] = [];
  if (body) {
    parts.push(`CUERPO: sexo ${body.sex}, altura ${body.heightCm} cm, forma ${body.shape}. Medidas aprox (cm): ${JSON.stringify(body.measures)}. Proporciones: ${JSON.stringify(body.ratios)}.${body.skinHex ? ` Tono de piel medido ${body.skinHex}.` : ""}${body.hairHex ? ` Pelo ${body.hairHex}.` : ""}`);
    if (body.analysis) parts.push(`ANÁLISIS CORPORAL PREVIO: tipo ${body.analysis.bodyType}; estación de color ${body.analysis.colorSeason}; reglas de calce: ${(body.analysis.fitRules || []).join("; ")}`);
  }
  if (face?.analysis) parts.push(`ROSTRO: forma ${face.analysis.faceShape}.`);
  if (pref) {
    parts.push(`PREFERENCIAS DECLARADAS: estilo "${pref.style}", presupuesto "${pref.budget}", le gusta: ${pref.likes.join(", ")}; no le gusta: ${pref.dislikes.join(", ")}. Notas: ${pref.notes}`);
    const sp = stylePrefs(pref);
    if (sp.favColors.length) parts.push(`COLORES FAVORITOS (priorízalos): ${sp.favColors.join(", ")}.`);
    if (sp.avoidColors.length) parts.push(`COLORES QUE EVITA (no los uses): ${sp.avoidColors.join(", ")}.`);
    parts.push(`NIVEL DE CAPAS: ${sp.layering}; ATREVIMIENTO: ${sp.boldness}.`);
    if (pref.aiProfile) parts.push(`PERFIL DE GUSTO APRENDIDO (de su feedback): ${pref.aiProfile}`);
  }
  if (rated.length) {
    const items = new Map((await all<Item>("items")).map((i) => [i.id, i.name]));
    parts.push("FEEDBACK RECIENTE DE OUTFITS:\n" + rated.map((o) => `- ${o.rating}/5 "${o.title}" (${o.itemIds.map((id) => items.get(id) || "?").join(" + ")})${o.feedback ? `: ${o.feedback}` : ""}`).join("\n"));
  }
  return parts.join("\n");
}

// ---------- wardrobe scan ----------
export const CATS = ["top", "bottom", "outerwear", "dress", "shoes", "accessory", "bag", "sleepwear", "underwear", "other"] as const;
export const CAT_ES: Record<string, string> = { top: "Parte de arriba", bottom: "Parte de abajo", outerwear: "Abrigo / chaqueta", dress: "Vestido / enterito", shoes: "Calzado", accessory: "Accesorio", bag: "Bolso / mochila", sleepwear: "Pijama / dormir", underwear: "Ropa interior", other: "Otro" };
export type SleepKind = "polera" | "pantalon" | "conjunto" | "otro";
export const SLEEP_ES: Record<SleepKind, string> = { polera: "Polera", pantalon: "Pantalón", conjunto: "Conjunto", otro: "Otro" };
/** Tipo de pijama a partir del subtipo (texto libre de la IA o del usuario). */
export function sleepKind(i: { category: string; subcategory?: string; name?: string }): SleepKind {
  const t = `${i.subcategory || ""} ${i.name || ""}`.toLowerCase();
  if (/conjunto|set\b|dos piezas|2 piezas|enterito|entero|camis[oó]n/.test(t)) return "conjunto";
  if (/pantal|short|bermuda|calza|buzo|jogger|bot[ií]n de abajo|parte de abajo/.test(t)) return "pantalon";
  if (/polera|camiseta|poler[oó]n|camisa|remera|blusa|top\b|manga|parte de arriba/.test(t)) return "polera";
  return "otro";
}
export const CONDITIONS = ["excelente", "buena", "desgastada", "manchada", "deteriorada"] as const;
export const COND_ES: Record<string, string> = { excelente: "Excelente", buena: "Buena", desgastada: "Desgastada", manchada: "Manchada / sucia", deteriorada: "Deteriorada" };
/** Fuera de los outfits para salir: ropa de casa, pijamas y ropa interior. */
export type Scope = "salir" | "casa" | "deporte" | "dormir";
export const SCOPE_ES: Record<Scope, string> = { salir: "Para salir", casa: "Para la casa", deporte: "Deporte", dormir: "Para dormir" };
const noInner = (i: Item) => i.category !== "sleepwear" && i.category !== "underwear";
const SPORT = /deport|gym|running|correr|buzo|zapatill|calza|jogger|sport|training/i;
export const forScope = (i: Item, sc: Scope) =>
  sc === "dormir" ? i.category === "sleepwear"
  : sc === "casa" ? noInner(i) && i.usage === "casa"
  : sc === "deporte" ? noInner(i) && (i.styles.some((x) => SPORT.test(x)) || SPORT.test(`${i.name} ${i.subcategory}`))
  : forOutfits(i);
export const forOutfits = (i: Item) => i.usage !== "casa" && i.category !== "sleepwear" && i.category !== "underwear";
export const defaultUsage = (category: string, condition?: string): "salir" | "casa" => (category === "sleepwear" || condition === "manchada" || condition === "deteriorada" ? "casa" : "salir");
const ItemSchema = z.object({
  name: z.string().describe("Nombre corto y descriptivo, ej: 'Camisa oxford celeste'"),
  category: z.enum(CATS),
  subcategory: z.string().describe("subtipo; si es pijama/ropa de dormir debe ser EXACTAMENTE \"Polera\" (parte de arriba), \"Pantalón\" (parte de abajo) o \"Conjunto\" (dos piezas o enterito)"),
  colors: z.array(z.object({ name: z.string(), hex: z.string().describe("#rrggbb") })),
  pattern: z.string(),
  material: z.string().describe("material probable"),
  fit: z.string().describe("calce/corte: slim, regular, oversize, recto, etc."),
  formality: z.number().int().describe("1=muy casual … 5=formal"),
  seasons: z.array(z.enum(["primavera", "verano", "otoño", "invierno"])),
  styles: z.array(z.string()).describe("estilos: casual, smart casual, streetwear, minimalista, deportivo, formal, etc."),
  notes: z.string().describe("detalles útiles para combinar"),
  condition: z.enum(CONDITIONS).describe("estado visible: excelente (como nueva), buena, desgastada (pilling, descolorida, estirada), manchada (manchas o suciedad visibles), deteriorada (rota, agujeros, deshilachada)"),
  conditionNote: z.string().describe("qué defecto se ve (vacío si ninguno)"),
  layer: z.enum(["base", "media", "exterior"]).describe("capa al vestir: base (polera, camiseta, ropa interior), media (camisa, camisa de lino/overshirt que puede ir abierta sobre una polera, sweater, polerón sin capucha), exterior (chaqueta, abrigo, parka, polerón con capucha pesado). Pantalones, calzado y accesorios: base"),
  confidence: z.number().describe("de 0 a 1: qué tan seguro estás de categoría, material y colores (baja si la foto es borrosa, la prenda está tapada o doblada)"),
  usage: z.enum(["salir", "casa"]).describe("'casa' si está manchada, deteriorada o muy gastada, o es pijama/ropa de dormir; si no, 'salir'"),
  box: z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }).describe("bounding box en píxeles de la imagen"),
});
const GUIDE = `GUÍA DE CATALOGACIÓN (síguela):
- Categoría: top = polera, camiseta, camisa, blusa, sweater liviano; outerwear = chaqueta, abrigo, parka, cardigan grueso, polerón con capucha o cierre; bottom = pantalón, jeans, short, falda; dress = vestido, enterito; shoes = todo calzado; underwear = calzoncillos, boxer, calzones, brasier, calcetines; sleepwear = pijamas; bag = bolsos, mochilas; accessory = gorro, cinturón, bufanda, reloj, lentes, joyas.
- Subcategoría concreta en español (ej: "Polera cuello redondo", "Camisa de lino", "Jeans recto", "Zapatilla urbana").
- Material por textura y caída: lino (trama visible, arrugas finas), algodón, mezclilla/denim, punto/tejido, lana, poliéster/sintético, cuero. Si dudas, di "algodón (probable)".
- Calce por silueta: slim, regular, holgado/oversize, recto, ancho, cropped.
- Colores: el color real de la TELA, sin sombras ni reflejos; máx. 3, del más al menos predominante.
- Patrón: liso, rayas, cuadros, estampado, logo pequeño, etc.
- Estado: sé exigente con manchas, pilling, decoloración, estiramiento, hoyos y costuras sueltas.`;
export async function detectItems(img: Img) {
  const st = settings();
  const key = `det:${st.provider}:${st.provider === "claude" ? st.model : st.geminiModel}:${hashStr(img.url)}`;
  const hit = await cacheGetAI<Awaited<ReturnType<typeof detectItemsOnce>>>(key);
  if (hit?.length) return structuredClone(hit);
  const r = await detectItemsRetry(img);
  if (r.length) await cachePutAI(key, structuredClone(r));
  return r;
}
async function detectItemsRetry(img: Img) {
  try { return await detectItemsOnce(img); } catch (e: any) { if (e?.status === 401 || e?.status === 429 || /API key|cuota/i.test(e?.message || "")) throw e; return detectItemsOnce(img); }
}
async function detectItemsOnce(img: Img) {
  const gem = settings().provider !== "claude";
  const boxTxt = gem
    ? "su bounding box en coordenadas NORMALIZADAS de 0 a 1000 relativas al ancho y alto de la imagen (x,y = esquina superior izquierda; w,h = ancho y alto)"
    : `su bounding box en píxeles absolutos de esta imagen de ${img.w}x${img.h} px (x,y = esquina superior izquierda)`;
  const r = await ask(z.object({ items: z.array(ItemSchema) }), [
    imgBlock(img.url),
    { type: "text", text: `Identifica CADA prenda, calzado, pijama, ropa interior o accesorio visible. Evalúa también su estado (manchas, suciedad, desgaste, roturas) (puede estar colgada, doblada, en el suelo o puesta). Para cada uno da ${boxTxt}. Da UN solo elemento por prenda (nunca juntes varias prendas en una entrada) y un bounding box AJUSTADO a esa prenda, sin incluir cama, piso, muebles ni otras prendas. Ignora muebles y fondo. Si hay una persona usándola, describe solo la ropa.
${GUIDE}` },
  ], "medium");
  if (gem && img.w && img.h) r.items.forEach((i) => { i.box = { x: (i.box.x / 1000) * img.w!, y: (i.box.y / 1000) * img.h!, w: (i.box.w / 1000) * img.w!, h: (i.box.h / 1000) * img.h! }; });
  r.items.forEach((i) => {
    i.formality = Math.min(5, Math.max(1, Math.round(Number(i.formality) || 3)));
    i.colors = (i.colors || []).slice(0, 4);
    i.seasons = i.seasons || []; i.styles = i.styles || [];
    if (!(CONDITIONS as readonly string[]).includes(i.condition)) i.condition = "buena";
    i.conditionNote = i.conditionNote || "";
    if (i.usage !== "salir" && i.usage !== "casa") i.usage = defaultUsage(i.category, i.condition);
    if (i.condition === "manchada" || i.condition === "deteriorada" || i.category === "sleepwear") i.usage = "casa";
    if (i.category === "sleepwear") i.subcategory = SLEEP_ES[sleepKind(i)];
    if (!["base", "media", "exterior"].includes(i.layer)) i.layer = i.category === "outerwear" ? "exterior" : "base";
    i.confidence = Math.min(1, Math.max(0, Number(i.confidence) || 0.7));
  });
  return r.items;
}

// ---------- segunda pasada: afinar cada prenda mirando su recorte limpio ----------
const RefineSchema = z.object({
  items: z.array(z.object({
    index: z.number().int(),
    name: z.string(), category: z.enum(CATS), subcategory: z.string(), material: z.string(), fit: z.string(), pattern: z.string(),
    layer: z.enum(["base", "media", "exterior"]),
    condition: z.enum(CONDITIONS), conditionNote: z.string(),
    confidence: z.number(),
  })),
});
type Detected = Awaited<ReturnType<typeof detectItemsOnce>>[number];
/** Una sola llamada por foto: la IA ve cada prenda recortada y corrige categoría, material, calce, patrón y estado. */
export async function refineItems(crops: string[], found: Detected[]) {
  const n = Math.min(crops.length, 6);
  if (!n) return found;
  const content: any[] = [];
  for (let k = 0; k < n; k++) { content.push({ type: "text", text: `Prenda ${k} (primera lectura: ${found[k].name}; ${found[k].category}; ${found[k].material}):` }); content.push(imgBlock(crops[k])); }
  content.push({ type: "text", text: `Mira CADA recorte de cerca y corrige la primera lectura si estaba equivocada: nombre, categoría, subcategoría, material (por textura y caída), calce, patrón, capa (base/media/exterior), estado y defectos.\n${GUIDE.replace(/^\n/, "")}\nUsa EXACTAMENTE el campo index dado.` });
  const r = await ask(RefineSchema, content, "low");
  for (const x of r.items) {
    const f = found[x.index];
    if (!f || x.index >= n) continue;
    Object.assign(f, { name: x.name || f.name, category: x.category, subcategory: x.subcategory, material: x.material || f.material, fit: x.fit || f.fit, pattern: x.pattern || f.pattern, layer: x.layer, condition: x.condition, conditionNote: x.conditionNote, confidence: Math.min(1, Math.max(0, Number(x.confidence) || f.confidence)) });
    if (f.category === "sleepwear") { f.subcategory = SLEEP_ES[sleepKind(f)]; f.usage = "casa"; }
    if (f.condition === "manchada" || f.condition === "deteriorada") f.usage = "casa";
  }
  return found;
}

// ---------- body analysis ----------
const BodySchema = z.object({
  bodyType: z.string(),
  summary: z.string(),
  proportions: z.string().describe("lectura de proporciones y qué equilibrar"),
  undertone: z.string().describe("subtono de piel: cálido, frío, neutro, oliva"),
  colorSeason: z.string().describe("estación de colorimetría"),
  palette: z.array(z.object({ name: z.string(), hex: z.string() })).describe("8-12 colores que favorecen"),
  avoidColors: z.array(z.object({ name: z.string(), hex: z.string() })),
  fitRules: z.array(z.string()).describe("reglas de calce concretas"),
  keyPieces: z.array(z.string()).describe("prendas clave que favorecen"),
  avoid: z.array(z.string()),
  sizeHints: z.string().describe("tallas probables (CL/US/EU) con la advertencia de que son aproximadas"),
  confidence: z.string().describe("qué tan confiable es el análisis y qué mejorar en las fotos"),
});
export async function analyzeBody(b: Body) {
  const content: any[] = [];
  if (b.front) content.push(imgBlock(b.front));
  if (b.side) content.push(imgBlock(b.side));
  content.push({ type: "text", text: `Fotos de cuerpo completo (frontal${b.side ? " y perfil" : ""}). Medidas calculadas con visión por computador en el dispositivo (aprox., ±3-6 cm): ${JSON.stringify(b.measures)}; proporciones ${JSON.stringify(b.ratios)}; forma calculada: ${b.shape}. Sexo: ${b.sex}. Tono de piel muestreado: ${b.skinHex || "n/d"}; pelo: ${b.hairHex || "n/d"}.
Haz un análisis de imagen personal completo: tipo de cuerpo (valida o corrige la forma calculada mirando las fotos), proporciones, subtono y colorimetría, paleta, reglas de calce, prendas clave, qué evitar y tallas aproximadas.` });
  return ask(BodySchema, content, "high");
}

// ---------- outfits ----------
const OutfitSchema = z.object({
  outfits: z.array(z.object({
    title: z.string(),
    occasion: z.string(),
    itemIds: z.array(z.string()).describe("ids EXACTOS de prendas del armario"),
    why: z.string().describe("por qué funciona: color, proporción, ocasión, clima"),
    stylingTips: z.array(z.string()).describe("cómo llevarlo: remangar, fajar, accesorios"),
    missing: z.array(z.string()).describe("prenda que lo mejoraría y que NO está en el armario (opcional)"),
    score: z.number().int().describe("1-10 qué tan bien encaja con el pedido y el perfil"),
    openIds: z.array(z.string()).describe("ids de prendas que van ABIERTAS sobre otra (ej: camisa de lino abierta sobre una polera); vacío si ninguna"),
    layering: z.string().describe("orden de capas de adentro hacia afuera, ej: 'Polera blanca → camisa de lino abierta → chaqueta'"),
  })),
  wardrobeGaps: z.array(z.string()).describe("compras más rentables para multiplicar combinaciones"),
});
export function wardrobeText(items: Item[]) {
  return items.map((i) => `${i.id} | ${i.name} | ${i.category}/${i.subcategory} | colores: ${i.colors.map((c) => c.name + " " + c.hex).join(", ")} | ${i.pattern} | ${i.material} | ${i.fit} | formalidad ${i.formality} | ${i.seasons.join("/")} | ${i.styles.join(", ")} | usado ${i.wornCount}x | capa ${i.layer || "base"} | estado ${i.condition || "buena"}${i.conditionNote ? " (" + i.conditionNote + ")" : ""}${i.evalNote ? " [nota del usuario: " + i.evalNote + "]" : ""} | uso ${i.usage || "salir"}${i.favorite ? " | FAVORITA" : ""}`).join("\n");
}
const STYLIST_RULES = `REGLAS DE ESTILISTA (aplícalas siempre):
- CAPAS (de adentro hacia afuera): base (polera/camiseta) → capa media (camisa, cárdigan, sweater, polerón) → abrigo. Una camisa de lino/algodón o un overshirt/cárdigan/chaqueta liviana puede ir ABIERTA sobre una polera lisa: úsalo cuando haga 14-24°C o para dar profundidad, y márcala en openIds. Sobre 24°C normalmente sin abrigo; bajo 12°C 2-3 capas (base + mid + abrigo).
- Una sola parte de abajo, un solo calzado, un solo abrigo. Vestido: sin polera ni pantalón (sí capa encima).
- COLOR: base neutra (blanco, negro, gris, beige, marino, denim) + máximo 1-2 colores de acento; monocromático en distintos tonos, análogos o complementarios con neutros en medio. Evita rojo con rosado, dos prendas muy saturadas y más de 3 matices. La capa abierta debe contrastar en tono (claro/oscuro) con la polera de abajo.
- ESTAMPADOS: máximo 1-2; si hay uno, el resto liso. Mezcla texturas (lino, denim, punto) pero no formalidades que difieran en 3+ niveles.
- PROPORCIONES: prenda holgada arriba con abajo ajustado/recto (o al revés); fajar la polera de abajo si la capa de encima es larga.
- Prioriza colores favoritos del usuario, nunca uses los que evita, no uses prendas de casa/manchadas/deterioradas, rota lo poco usado.
- Sé ingenioso: en cada outfit propón un detalle que lo eleve (remangar, cuello abierto, cinturón a tono, calzado que cierre la paleta) y varía la fórmula entre outfits.`;
function sleepOutfits(items: Item[], count: number) {
  const k = (i: Item) => sleepKind(i);
  const sets = items.filter((i) => k(i) === "conjunto"), tops = items.filter((i) => k(i) === "polera"), bots = items.filter((i) => k(i) === "pantalon");
  const combos: string[][] = [...sets.map((i) => [i.id])];
  for (const t of tops) for (const b of bots) combos.push([t.id, b.id]);
  if (!combos.length) throw new Error("No tienes pijamas catalogados. Agrégalos en el armario como «Pijama / dormir».");
  const byId = new Map(items.map((i) => [i.id, i]));
  const outfits = combos.sort(() => Math.random() - 0.5).slice(0, count).map((ids, n) => ({ title: `Pijama ${n + 1}`, occasion: "Dormir", itemIds: ids, why: "Combinación de tus prendas para dormir.", stylingTips: [] as string[], missing: [] as string[], score: 7, openIds: [] as string[], layering: ids.map((id) => byId.get(id)!.name).join(" + "), colorNote: "" }));
  return { outfits, wardrobeGaps: [] as string[], fallback: undefined as string | undefined };
}
export async function suggestOutfits(req: { occasion: string; weather: string; mood: string; count: number; mustInclude?: Item[]; layering?: "poco" | "normal" | "capas"; scope?: Scope }) {
  const scope = req.scope || "salir";
  const items = (await all<Item>("items")).filter((i) => forScope(i, scope));
  if (scope === "dormir") return sleepOutfits(items, req.count);
  if (items.length < 2) throw new Error(scope === "salir" ? "Necesitas al menos 2 prendas para salir (las de casa, pijamas y ropa interior no entran en los outfits)." : `Necesitas al menos 2 prendas marcadas para «${SCOPE_ES[scope]}». Edita tus prendas (uso o estilo deportivo) y reintenta.`);
  const ctx = await userContext();
  const pref0 = await getRec<Pref>("profile", "pref");
  const pref = req.layering ? ({ ...(pref0 || {}), layering: req.layering } as Pref) : pref0;
  const sp = stylePrefs(pref), cl = parseWeather(req.weather);
  const recent = (await all<Outfit>("outfits")).filter((o) => o.worn?.length).slice(0, 10);
  const byId = new Map(items.map((i) => [i.id, i]));
  const combos = buildCombos(items, { weather: req.weather, pref, must: req.mustInclude, limit: 8, anyUsage: scope !== "salir" });
  const finish = (os: any[]) => os.map((o) => {
    const fixed = repairOutfit(o.itemIds || [], byId, sp, cl);
    const open = (o.openIds || []).filter((id: string) => fixed.itemIds.includes(id));
    const its = fixed.itemIds.map((id) => byId.get(id)!).filter(Boolean);
    const openIds = open.length ? open : fixed.open;
    return { ...o, itemIds: fixed.itemIds, openIds, layering: o.layering || layerSummary(its, openIds), colorNote: fixed.check.harmony.note, stylingTips: o.stylingTips || [] };
  }).filter((o) => o.itemIds.length >= 2);
  const local = (why: string) => ({
    outfits: combos.slice(0, req.count).map((c, n) => {
      const its = c.itemIds.map((id) => byId.get(id)!).filter(Boolean);
      return { title: `Combinación ${n + 1}`, occasion: req.occasion || "día a día", itemIds: c.itemIds, why: `${c.check.harmony.note}.${c.open.length ? " Capa abierta para dar profundidad." : ""}`, stylingTips: [], missing: [], score: Math.max(1, Math.min(10, Math.round(c.score / 10))), openIds: c.open, layering: layerSummary(its, c.open) };
    }),
    wardrobeGaps: [] as string[], fallback: why,
  });
  let r: { outfits: any[]; wardrobeGaps: string[]; fallback?: string };
  try {
    r = await ask(OutfitSchema, [{ type: "text", text: `ARMARIO (id | nombre | categoría | colores | patrón | material | calce | formalidad | temporadas | estilos | uso):
${wardrobeText(items)}

${ctx}

OUTFITS USADOS RECIENTEMENTE (evita repetirlos tal cual): ${recent.map((o) => o.itemIds.join("+")).join("; ") || "ninguno"}

CANDIDATOS PRE-ARMADOS por el motor local (ya cumplen capas y color; úsalos de inspiración, mejóralos o descártalos):
${combos.map((c, n) => `${n + 1}. ${c.itemIds.join("+")}${c.open.length ? ` (abierta: ${c.open.join(",")})` : ""} · puntaje ${c.score} · ${c.check.harmony.note}`).join("\n") || "ninguno"}

${STYLIST_RULES}
Capas recomendadas por el clima: ${layerTarget(cl, sp)} sobre la base.

CONTEXTO DE USO: ${SCOPE_ES[scope]}${scope === "casa" ? " (SOLO ropa de casa, cómoda; abrígala o aliviánala según la temperatura)" : scope === "deporte" ? " (ropa deportiva funcional)" : ""}.
PEDIDO: ocasión "${req.occasion || "día a día"}"; clima: ${req.weather || "no especificado"}; estilo/ánimo: "${req.mood || "libre"}".${req.mustInclude?.length ? ` DEBE incluir: ${req.mustInclude.map((i) => i.id + " " + i.name).join(", ")}.` : ""}
Crea ${req.count} outfits distintos usando SOLO ids del armario (cada outfit completo: arriba + abajo o vestido, calzado si hay, capas según clima). Aplica teoría del color, proporciones del cuerpo y lo aprendido del feedback (repite lo que puntuó alto, evita lo que puntuó bajo). Ordena del mejor al peor.` }], "low", "", 40_000);
  } catch (e: any) {
    // sin clave / sin cuota: el motor local sigue funcionando (gratis y sin red)
    if (!combos.length) throw e;
    r = local(String(e?.message || e));
  }
  r.outfits = finish(r.outfits);
  if (!r.outfits.length && combos.length) r = local("La IA no devolvió combinaciones válidas");
  r.outfits = finish(r.outfits);
  return r;
}

// ---------- styles ----------
const StyleSchema = z.object({
  styles: z.array(z.object({
    name: z.string(),
    description: z.string(),
    whyForYou: z.string(),
    palette: z.array(z.object({ name: z.string(), hex: z.string() })),
    keyPieces: z.array(z.string()),
    ownedItemIds: z.array(z.string()).describe("ids del armario que ya encajan"),
    buyNext: z.array(z.string()).describe("3-5 compras concretas para lograrlo"),
    references: z.array(z.string()).describe("búsquedas de referencia para Pinterest/Google, ej: 'smart casual hombre otoño'"),
  })),
});
export async function suggestStyles(focus: string) {
  const items = (await all<Item>("items")).filter(forOutfits);
  return ask(StyleSchema, [{ type: "text", text: `ARMARIO:\n${wardrobeText(items) || "(vacío)"}\n\n${await userContext()}\n\nPropón 4 estilos personales que le favorezcan${focus ? ` (enfoque: ${focus})` : ""}, aprovechando lo que ya tiene y lo que le queda bien según su cuerpo y colorimetría.` }], "high");
}

// ---------- hair ----------
const HairSchema = z.object({
  faceShape: z.string(),
  features: z.string().describe("rasgos relevantes: frente, mandíbula, textura y densidad de pelo, entradas, etc."),
  hairType: z.string(),
  recommendations: z.array(z.object({
    name: z.string(),
    description: z.string(),
    whyItSuits: z.string(),
    barberInstructions: z.string().describe("texto exacto para pedirlo: números de máquina, largo en cm, degradado, textura"),
    maintenance: z.string(),
    products: z.array(z.string()),
    difficulty: z.string().describe("fácil / media / alta"),
    searchQuery: z.string().describe("búsqueda de imágenes de referencia"),
    previewPrompt: z.string().describe("instrucción en inglés para un editor de imágenes: cambiar SOLO el peinado de la persona a este corte, manteniendo cara, identidad, ropa y fondo"),
  })),
  avoid: z.array(z.string()),
  extras: z.string().describe("barba/cejas/color de pelo sugeridos si aplica"),
});
export async function analyzeHair(f: Face, wish: string) {
  const content: any[] = [];
  if (f.photo) content.push(imgBlock(f.photo));
  content.push({ type: "text", text: `Foto frontal del rostro. Métricas de landmarks faciales medidas en el dispositivo: ${JSON.stringify(f.metrics)}; forma estimada por geometría: ${f.shapeGuess}.
${await userContext()}
${wish ? `Lo que busca: ${wish}.` : ""}
Valida la forma del rostro mirando la foto y recomienda 6 cortes de pelo (variados en largo y mantención) que le favorezcan de verdad, considerando su tipo de pelo visible.` });
  return ask(HairSchema, content, "high");
}

// ---------- self-improvement: learn taste from feedback ----------
const ProfileSchema = z.object({ profile: z.string().describe("perfil de gusto en 4-8 frases accionables"), likes: z.array(z.string()), dislikes: z.array(z.string()) });
export async function learnTaste() {
  const items = new Map((await all<Item>("items")).map((i) => [i.id, i]));
  const outs = (await all<Outfit>("outfits")).filter((o) => o.rating || o.worn?.length);
  if (outs.length < 3) return null;
  const lines = outs.slice(0, 60).map((o) => `${o.rating ?? "-"}/5, usado ${o.worn?.length ?? 0}x: ${o.itemIds.map((id) => items.get(id)?.name || "?").join(" + ")}${o.feedback ? ` — "${o.feedback}"` : ""}`);
  const fav = [...items.values()].filter((i) => i.favorite || i.wornCount > 2).map((i) => i.name);
  return ask(ProfileSchema, [{ type: "text", text: `Historial de outfits con puntuación del usuario:\n${lines.join("\n")}\nPrendas favoritas/más usadas: ${fav.join(", ") || "-"}\nDeduce su perfil de gusto real (colores, siluetas, formalidad, combinaciones que ama u odia) para personalizar futuras recomendaciones.` }], "medium");
}

export async function testKey() {
  const s = settings();
  if (s.provider !== "claude") { await askGemini(z.object({ ok: z.boolean() }), [{ type: "text", text: "Responde con ok=true" }], SYSTEM); return "ok"; }
  await claudeClient().messages.create({ model: s.model || "claude-opus-5-5", max_tokens: 64, output_config: { effort: "low" }, messages: [{ role: "user", content: "Responde solo: OK" }] } as any);
  return "ok";
}


// ---------- estado de prendas e inventario ----------
const CondSchema = z.object({ items: z.array(z.object({ id: z.string(), condition: z.enum(CONDITIONS), conditionNote: z.string(), usage: z.enum(["salir", "casa"]) })) });
/** Evalúa el estado de hasta 6 prendas ya guardadas a partir de su foto. */
export async function assessConditions(batch: Item[]) {
  const content: any[] = [];
  batch.forEach((i) => { content.push({ type: "text", text: `Prenda id=${i.id} (${i.name}):` }); content.push(imgBlock(i.img)); });
  content.push({ type: "text", text: "Para cada prenda evalúa el estado visible (excelente, buena, desgastada, manchada, deteriorada), el defecto concreto si lo hay y si sirve para 'salir' o solo para 'casa' (manchada, deteriorada, muy gastada o pijama). Usa EXACTAMENTE los ids dados." });
  const r = await ask(CondSchema, content, "low");
  const ids = new Set(batch.map((b) => b.id));
  return r.items.filter((x) => ids.has(x.id));
}

const InvSchema = z.object({
  summary: z.string().describe("2-3 frases sobre el estado general del armario"),
  replace: z.array(z.object({ itemId: z.string(), reason: z.string() })).describe("prendas que conviene reemplazar pronto (desgastadas, estiradas, ropa interior/pijamas viejos)"),
  discard: z.array(z.object({ itemId: z.string(), reason: z.string() })).describe("prendas para botar o donar (deterioradas o sin uso útil)"),
  missing: z.array(z.object({ item: z.string(), category: z.string(), why: z.string(), priority: z.enum(["alta", "media", "baja"]) })).describe("lo que falta para tener un armario completo y versátil"),
});
export async function inventoryReview() {
  const items = await all<Item>("items");
  if (!items.length) throw new Error("Agrega prendas a tu armario primero.");
  const counts = CATS.map((c) => `${CAT_ES[c]}: ${items.filter((i) => i.category === c).length}`).join(", ");
  const r = await ask(InvSchema, [{ type: "text", text: `INVENTARIO COMPLETO (id | nombre | categoría | colores | ... | estado | uso):\n${wardrobeText(items)}\n\nCONTEO: ${counts}\n\n${await userContext()}\n\nHaz una revisión de inventario: qué conviene reemplazar, qué botar o donar, y qué falta (considera ropa interior y pijamas: cantidad razonable para una semana, básicos, calzado, abrigo, ropa de casa). Sé concreto y priorizado; no inventes ids.` }], "medium");
  const ids = new Set(items.map((i) => i.id));
  r.replace = r.replace.filter((x) => ids.has(x.itemId));
  r.discard = r.discard.filter((x) => ids.has(x.itemId));
  return r;
}

const ReevalSchema = z.object({
  condition: z.enum(CONDITIONS),
  conditionNote: z.string().describe("defectos concretos: manchas (dónde), desgaste, roturas; vacío si ninguno"),
  usage: z.enum(["salir", "casa"]),
  verdict: z.string().describe("1-2 frases: qué ves, qué cambió respecto de la evaluación anterior y qué recomiendas (lavar, remendar, reemplazar, botar)"),
});
/** Reevalúa una prenda con su foto, fotos de detalle opcionales y la nota del usuario (que se toma como dato verdadero). */
export async function reassessItem(i: Item, note: string, details: string[]) {
  const content: any[] = [{ type: "text", text: "Foto principal de la prenda:" }, imgBlock(i.imgMode === "blanco" && i.imgAlt ? i.imgAlt : i.img)];
  details.forEach((d, k) => { content.push({ type: "text", text: `Foto de detalle ${k + 1}:` }); content.push(imgBlock(d)); });
  content.push({ type: "text", text: `Prenda: ${i.name} (${i.category}). Evaluación anterior: ${i.condition || "sin evaluar"}${i.conditionNote ? " — " + i.conditionNote : ""}; uso ${i.usage || "salir"}.
${note ? `NOTA DEL USUARIO (es información cierta, tómala en cuenta aunque no se vea en la foto): ${note}` : "El usuario no agregó notas."}
Reevalúa el estado: revisa con atención manchas, suciedad, decoloración, pilling, estiramiento, hoyos y costuras. Una mancha leve que sale al lavar es "manchada" solo si se ve claramente; si hay roturas o desgaste fuerte es "deteriorada". 'casa' si está manchada, deteriorada o muy gastada.` });
  return ask(ReevalSchema, content, "medium");
}

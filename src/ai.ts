// Claude API layer. The API key is entered by the user and stored only on their device.
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { settings, all, getRec, type Item, type Outfit, type Body, type Face, type Pref } from "./db";

function client() {
  const s = settings();
  if (!s.apiKey) throw new Error("Falta tu API key de Anthropic. Ve a Ajustes.");
  return new Anthropic({ apiKey: s.apiKey, dangerouslyAllowBrowser: true, maxRetries: 2, timeout: 180_000 });
}

type Img = { url: string; w?: number; h?: number };
const imgBlock = (dataUrl: string) => {
  const m = /^data:(image\/[a-z]+);base64,(.*)$/.exec(dataUrl);
  if (!m) throw new Error("Imagen inválida");
  return { type: "image" as const, source: { type: "base64" as const, media_type: m[1] as "image/jpeg", data: m[2] } };
};

const SYSTEM = `Eres "Armario IA", estilista personal experto, asesor de imagen y barbero/peluquero profesional.
Respondes SIEMPRE en español neutro de Chile, con tono directo y concreto.
Principios: honestidad (si la foto no permite concluir algo, dilo), recomendaciones realistas y usables, explica el porqué en términos de proporciones, color, ocasión y clima.
Nunca hagas comentarios hirientes sobre el cuerpo; enfócate en lo que favorece.`;

async function ask<T extends z.ZodType>(schema: T, content: any[], effort: "low" | "medium" | "high" = "medium", extraSystem = ""): Promise<z.infer<T>> {
  const s = settings();
  const res = await client().beta.messages.parse({
    model: s.model || "claude-opus-5-5",
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system: SYSTEM + (extraSystem ? "\n\n" + extraSystem : ""),
    messages: [{ role: "user", content }],
    output_config: { effort, format: betaZodOutputFormat(schema) },
  } as any);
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
    if (pref.aiProfile) parts.push(`PERFIL DE GUSTO APRENDIDO (de su feedback): ${pref.aiProfile}`);
  }
  if (rated.length) {
    const items = new Map((await all<Item>("items")).map((i) => [i.id, i.name]));
    parts.push("FEEDBACK RECIENTE DE OUTFITS:\n" + rated.map((o) => `- ${o.rating}/5 "${o.title}" (${o.itemIds.map((id) => items.get(id) || "?").join(" + ")})${o.feedback ? `: ${o.feedback}` : ""}`).join("\n"));
  }
  return parts.join("\n");
}

// ---------- wardrobe scan ----------
export const CATS = ["top", "bottom", "outerwear", "dress", "shoes", "accessory", "bag", "other"] as const;
export const CAT_ES: Record<string, string> = { top: "Parte de arriba", bottom: "Parte de abajo", outerwear: "Abrigo / chaqueta", dress: "Vestido / enterito", shoes: "Calzado", accessory: "Accesorio", bag: "Bolso / mochila", other: "Otro" };
const ItemSchema = z.object({
  name: z.string().describe("Nombre corto y descriptivo, ej: 'Camisa oxford celeste'"),
  category: z.enum(CATS),
  subcategory: z.string(),
  colors: z.array(z.object({ name: z.string(), hex: z.string().describe("#rrggbb") })),
  pattern: z.string(),
  material: z.string().describe("material probable"),
  fit: z.string().describe("calce/corte: slim, regular, oversize, recto, etc."),
  formality: z.number().int().describe("1=muy casual … 5=formal"),
  seasons: z.array(z.enum(["primavera", "verano", "otoño", "invierno"])),
  styles: z.array(z.string()).describe("estilos: casual, smart casual, streetwear, minimalista, deportivo, formal, etc."),
  notes: z.string().describe("detalles útiles para combinar"),
  box: z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }).describe("bounding box en píxeles de la imagen"),
});
export async function detectItems(img: Img) {
  const r = await ask(z.object({ items: z.array(ItemSchema) }), [
    imgBlock(img.url),
    { type: "text", text: `Imagen de ${img.w}x${img.h} px. Identifica CADA prenda, calzado o accesorio visible (puede estar colgada, doblada, en el suelo o puesta). Para cada uno da su bounding box en píxeles absolutos de esta imagen (x,y = esquina superior izquierda). Ignora muebles y fondo. Si hay una persona usándola, describe solo la ropa.` },
  ], "medium");
  return r.items;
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
  })),
  wardrobeGaps: z.array(z.string()).describe("compras más rentables para multiplicar combinaciones"),
});
export function wardrobeText(items: Item[]) {
  return items.map((i) => `${i.id} | ${i.name} | ${i.category}/${i.subcategory} | colores: ${i.colors.map((c) => c.name + " " + c.hex).join(", ")} | ${i.pattern} | ${i.material} | ${i.fit} | formalidad ${i.formality} | ${i.seasons.join("/")} | ${i.styles.join(", ")} | usado ${i.wornCount}x${i.favorite ? " | FAVORITA" : ""}`).join("\n");
}
export async function suggestOutfits(req: { occasion: string; weather: string; mood: string; count: number; mustInclude?: Item[] }) {
  const items = await all<Item>("items");
  if (items.length < 2) throw new Error("Agrega al menos 2 prendas a tu armario primero.");
  const ctx = await userContext();
  const recent = (await all<Outfit>("outfits")).filter((o) => o.worn?.length).slice(0, 10);
  const r = await ask(OutfitSchema, [{ type: "text", text: `ARMARIO (id | nombre | categoría | colores | patrón | material | calce | formalidad | temporadas | estilos | uso):
${wardrobeText(items)}

${ctx}

OUTFITS USADOS RECIENTEMENTE (evita repetirlos tal cual): ${recent.map((o) => o.itemIds.join("+")).join("; ") || "ninguno"}

PEDIDO: ocasión "${req.occasion || "día a día"}"; clima: ${req.weather || "no especificado"}; estilo/ánimo: "${req.mood || "libre"}".${req.mustInclude?.length ? ` DEBE incluir: ${req.mustInclude.map((i) => i.id + " " + i.name).join(", ")}.` : ""}
Crea ${req.count} outfits distintos usando SOLO ids del armario (cada outfit completo: arriba + abajo o vestido, calzado si hay, capa exterior si el clima lo pide). Aplica teoría del color, proporciones del cuerpo y lo aprendido del feedback (repite lo que puntuó alto, evita lo que puntuó bajo). Ordena del mejor al peor.` }], "high");
  const ids = new Set(items.map((i) => i.id));
  r.outfits = r.outfits.map((o) => ({ ...o, itemIds: o.itemIds.filter((id) => ids.has(id)) })).filter((o) => o.itemIds.length >= 2);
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
  const items = await all<Item>("items");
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
  const r = await client().messages.create({ model: settings().model || "claude-opus-5-5", max_tokens: 64, output_config: { effort: "low" }, messages: [{ role: "user", content: "Responde solo: OK" }] } as any);
  return r.content.find((b: any) => b.type === "text") ? "ok" : "ok";
}

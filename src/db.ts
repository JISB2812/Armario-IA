import { createStore, get, set, del, entries, clear } from "idb-keyval";
import { validateBackup, migrateRecord, stripLocal, lruTrim, SCHEMA_VERSION } from "./util";

export type Rec = { id: string; updatedAt: number; deleted?: boolean };

export type Item = Rec & {
  img: string; // dataURL jpeg
  thumb?: string; // miniatura local (se regenera por dispositivo)
  thumbOf?: number; // largo de img del que se generó
  name: string;
  category: string; // top, bottom, outerwear, dress, shoes, accessory, bag, other
  subcategory: string;
  colors: { name: string; hex: string }[];
  pattern: string;
  material: string;
  fit: string;
  formality: number; // 1-5
  seasons: string[];
  styles: string[];
  notes: string;
  wornCount: number;
  lastWorn?: number;
  favorite?: boolean;
  condition?: string; // excelente | buena | desgastada | manchada | deteriorada
  conditionNote?: string;
  usage?: "salir" | "casa"; // para salir o solo para andar en la casa
  layer?: "base" | "media" | "exterior"; // capa: base (polera), media (camisa, sweater), exterior (chaqueta, abrigo)
  confidence?: number; // 0-1, confianza de la IA al catalogar
  review?: boolean; // guardada automáticamente con dudas: conviene revisarla
  evalNote?: string; // nota del usuario sobre el estado (la IA la toma como dato)
  imgAlt?: string; // la otra versión de la foto (la que no se está mostrando)
  imgMode?: "blanco" | "original"; // cuál es `img`: fondo blanco o foto original
};

export type InvSnap = { t: number; total: number; salir: number; casa: number; replace: number; byCat: Record<string, number>; missing: string[]; discard: string[] };
export type Inventory = Rec & { snaps: InvSnap[] };

export type Outfit = Rec & {
  title: string;
  occasion: string;
  itemIds: string[];
  why: string;
  stylingTips: string[];
  missing: string[];
  score: number;
  rating?: number; // 1-5 user feedback
  feedback?: string;
  worn?: number[];
  saved?: boolean;
  tryOnImg?: string;
  openIds?: string[]; // prendas que van abiertas sobre otra (camisa, overshirt…)
  layering?: string; // resumen de capas
  colorNote?: string;
};

export type Body = Rec & {
  heightCm: number;
  sex: string;
  front?: string; // dataURL
  side?: string;
  moldeFront?: string;
  moldeSide?: string;
  measures: Record<string, number>;
  ratios: Record<string, number>;
  shape: string;
  skinHex?: string;
  hairHex?: string;
  analysis?: any; // Claude analysis
};

export type Face = Rec & {
  photo?: string;
  metrics: Record<string, number>;
  shapeGuess: string;
  analysis?: any;
  previews?: { style: string; img: string }[];
};

export type Pref = Rec & { summary: string; likes: string[]; dislikes: string[]; style: string; budget: string; notes: string; aiProfile?: string; favColors?: string[]; avoidColors?: string[]; layering?: "poco" | "normal" | "capas"; boldness?: "clasico" | "equilibrado" | "atrevido"; occasions?: string[] };

const stores = {
  items: createStore("armario-items", "kv"),
  outfits: createStore("armario-outfits", "kv"),
  profile: createStore("armario-profile", "kv"), // body, face, pref docs keyed by id
};
export type StoreName = keyof typeof stores;
export const STORE_NAMES = Object.keys(stores) as StoreName[];

type Listener = (store: StoreName) => void;
const listeners: Listener[] = [];
export const onChange = (f: Listener) => listeners.push(f);
const emit = (s: StoreName) => listeners.forEach((f) => f(s));

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export async function put<T extends Rec>(store: StoreName, rec: T, opts: { silent?: boolean; keepTime?: boolean } = {}) {
  if (!opts.keepTime) rec.updatedAt = Date.now();
  await set(rec.id, rec, stores[store]);
  if (!opts.silent) emit(store);
  return rec;
}
export async function getRec<T extends Rec>(store: StoreName, id: string): Promise<T | undefined> {
  const r = (await get(id, stores[store])) as T | undefined;
  return r && !r.deleted ? r : undefined;
}
export async function getRaw<T extends Rec>(store: StoreName, id: string): Promise<T | undefined> {
  return (await get(id, stores[store])) as T | undefined;
}
export async function all<T extends Rec>(store: StoreName, includeDeleted = false): Promise<T[]> {
  const e = await entries(stores[store]);
  return (e.map(([, v]) => v) as T[]).filter((r) => includeDeleted || !r.deleted).sort((a, b) => b.updatedAt - a.updatedAt);
}
export async function remove(store: StoreName, id: string) {
  // tombstone for sync
  const r = await getRaw(store, id);
  if (!r) return;
  await put(store, { id, updatedAt: Date.now(), deleted: true } as Rec);
}
export async function purge(store: StoreName, id: string) {
  await del(id, stores[store]);
}

// Settings live in localStorage (per device, never synced: API keys stay local)
export type Settings = {
  provider: "gemini" | "claude";
  geminiKey: string;
  geminiModel: string;
  apiKey: string;
  model: string;
  falKey: string;
  falEditModel: string;
  falTryOnModel: string;
  sbUrl: string;
  sbKey: string;
  city: string;
  theme: "auto" | "light" | "dark";
  photoMode: "blanco" | "original"; // foto que se muestra en prendas nuevas
  detailPass: boolean; // segunda pasada de IA sobre cada recorte (más precisa, 1 llamada extra por foto)
  rememberKeys: boolean; // false: las claves solo viven en esta sesión (sessionStorage)
};
const DEF: Settings = {
  provider: "gemini",
  geminiKey: "",
  geminiModel: "gemini-3.8-flash",
  apiKey: "",
  model: "claude-opus-5-5",
  falKey: "",
  falEditModel: "fal-ai/nano-banana-pro/edit",
  falTryOnModel: "fal-ai/fashn/tryon/v1.6",
  sbUrl: "",
  sbKey: "",
  city: "",
  theme: "auto",
  photoMode: "blanco",
  detailPass: true,
  rememberKeys: true,
};
const SECRET_KEYS = ["geminiKey", "apiKey", "falKey", "sbKey"] as const;
const parse = (raw: string | null) => { try { return JSON.parse(raw || "{}"); } catch { return {}; } };
export function settings(): Settings {
  const base = parse(localStorage.getItem("armario-settings"));
  const sess = parse(sessionStorage.getItem("armario-keys"));
  return { ...DEF, ...base, ...(base.rememberKeys === false ? sess : {}) };
}
export function saveSettings(s: Partial<Settings>) {
  const next = { ...settings(), ...s } as Settings;
  const secrets: Record<string, string> = {};
  const rest: Record<string, unknown> = { ...next };
  if (next.rememberKeys === false) for (const k of SECRET_KEYS) { secrets[k] = next[k]; rest[k] = ""; }
  localStorage.setItem("armario-settings", JSON.stringify(rest));
  if (next.rememberKeys === false) sessionStorage.setItem("armario-keys", JSON.stringify(secrets)); else sessionStorage.removeItem("armario-keys");
}

export async function exportAll() {
  const out: Record<string, Rec[]> = {};
  for (const s of STORE_NAMES) out[s] = (await all(s, true)).map(stripLocal);
  return { app: "armario-ia", version: SCHEMA_VERSION, exportedAt: Date.now(), data: out };
}
export async function importAll(json: any) {
  validateBackup(json, STORE_NAMES);
  let n = 0;
  for (const s of STORE_NAMES) {
    for (const raw of (json.data?.[s] || []) as Rec[]) {
      const r = migrateRecord(s, raw, Number(json.version) || 1).rec as Rec;
      const cur = await getRaw(s, r.id);
      if (!cur || cur.updatedAt < r.updatedAt) {
        await put(s, r, { silent: true, keepTime: true });
        n++;
      }
    }
    emit(s);
  }
  return n;
}

/** Borra todo lo guardado localmente (privacidad). Las filas ya sincronizadas en tu Supabase no se tocan. */
export async function wipeAll() {
  for (const s of STORE_NAMES) await clear(stores[s]);
  await clear(cacheStore);
}

// Caché local de análisis de IA por foto (no se sincroniza ni se exporta): evita gastar cuota al repetir una foto.
const cacheStore = createStore("armario-cache", "kv");
const CACHE_MAX = 40;
export async function cacheGetAI<T>(key: string): Promise<T | undefined> {
  try { const v = await get<T>(key, cacheStore); if (v !== undefined) await touchCache(key); return v; } catch { return undefined; }
}
export async function cachePutAI(key: string, val: unknown) {
  try { await set(key, val, cacheStore); await touchCache(key); } catch {}
}
async function touchCache(key: string) {
  const { order, drop } = lruTrim((await get<string[]>("__order", cacheStore)) || [], key, CACHE_MAX);
  for (const k of drop) await del(k, cacheStore);
  await set("__order", order, cacheStore);
}
/** Pide al navegador no desalojar los datos (fotos) bajo presión de espacio. */
export async function requestPersistence() {
  try { if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist(); } catch {}
}

const meta = createStore("armario-meta", "kv");
/** Migra los datos locales al esquema actual (una sola vez por versión). Devuelve cuántos registros cambió. */
export async function runMigrations() {
  const cur = Number((await get("schema", meta)) || 1);
  if (cur >= SCHEMA_VERSION) return 0;
  let n = 0;
  for (const s of STORE_NAMES) {
    for (const r of await all<Rec>(s, true)) {
      const m = migrateRecord(s, r, cur);
      if (m.changed) { await put(s, m.rec, { silent: true, keepTime: true }); n++; }
    }
  }
  await set("schema", SCHEMA_VERSION, meta);
  return n;
}

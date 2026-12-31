// Pure helpers (no DOM / no storage) so they can be unit-tested.
export const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

const IMG_FIELDS = ["img", "thumb", "photo", "front", "side", "moldeFront", "moldeSide", "tryOnImg"];
/** Una imagen válida es un data:image base64 o una URL https sin comillas ni símbolos de HTML (evita inyección vía innerHTML). */
export const isSafeImg = (v: unknown) => v === undefined || v === null || v === "" || (typeof v === "string" && /^(data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+|https:\/\/[^\s"'<>`]+)$/.test(v));

/** Valida un respaldo JSON antes de importarlo. Lanza Error con mensaje en español. */
export function validateBackup(json: any, storeNames: readonly string[], maxRecords = 20000) {
  if (!json || typeof json !== "object" || json.app !== "armario-ia") throw new Error("Este archivo no es un respaldo de Armario IA.");
  if (typeof json.version === "number" && json.version > SCHEMA_VERSION) throw new Error("El respaldo es de una versión más nueva. Actualiza la app e inténtalo otra vez.");
  if (!json.data || typeof json.data !== "object") throw new Error("El respaldo está vacío o dañado.");
  let n = 0;
  for (const s of storeNames) {
    const arr = json.data[s];
    if (arr === undefined) continue;
    if (!Array.isArray(arr)) throw new Error("El respaldo está dañado.");
    for (const r of arr) {
      if (!r || typeof r.id !== "string" || !r.id || typeof r.updatedAt !== "number") throw new Error("El respaldo contiene registros no válidos.");
      for (const f of IMG_FIELDS) if (!isSafeImg(r[f])) throw new Error("El respaldo contiene imágenes no válidas.");
      if (Array.isArray(r.previews)) for (const p of r.previews) if (!isSafeImg(p?.img)) throw new Error("El respaldo contiene imágenes no válidas.");
      if (++n > maxRecords) throw new Error("El respaldo es demasiado grande.");
    }
  }
}

/** Traduce errores técnicos a mensajes claros para la persona. */
export function friendlyError(e: any, online = true): string {
  const msg = String(e?.message ?? e ?? "");
  if (!online || /failed to fetch|networkerror|load failed|network request failed/i.test(msg)) return "Sin conexión. Revisa tu internet e inténtalo de nuevo.";
  if (e?.name === "AbortError" || e?.name === "TimeoutError") return "Tardó demasiado en responder. Inténtalo otra vez.";
  if (/could not be decoded|decode|InvalidStateError|NotReadableError|NotFoundError|The requested file could not be read/i.test(msg) || e?.name === "NotReadableError") return "No se pudo leer esta foto. Puede ser un formato no compatible (HEIC/HEIF) o Android ya no da acceso al archivo: vuelve a seleccionarla.";
  if (/out of memory|allocation|Array buffer allocation/i.test(msg)) return "El teléfono se quedó sin memoria con esta foto. Cierra otras apps o prueba con menos fotos a la vez.";
  if (e?.status === 401) return msg.includes("Google") ? msg : "API key inválida. Revísala en Ajustes.";
  if (e?.status === 429) return msg.includes("cuota") ? msg : "Límite de uso de la API alcanzado. Espera un momento.";
  return msg || "Algo salió mal. Inténtalo de nuevo.";
}

export function weatherDesc(code: number) {
  return code === 0 ? "despejado" : code < 4 ? "parcialmente nublado" : code < 50 ? "neblina" : code < 70 ? "lluvia" : code < 80 ? "nieve" : code < 90 ? "chubascos" : "tormenta";
}

/** Caché simple con vencimiento; `now` inyectable para tests. */
export function cacheGet(raw: string | null, maxAgeMs: number, now = Date.now()): string | null {
  if (!raw) return null;
  try {
    const { t, v } = JSON.parse(raw);
    return typeof t === "number" && now - t <= maxAgeMs && typeof v === "string" ? v : null;
  } catch { return null; }
}
export const cacheSet = (v: string, now = Date.now()) => JSON.stringify({ t: now, v });

export function formatBytes(n: number) {
  return n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(2)} GB`;
}

// ---------- Esquema, migraciones y fusión por campo ----------
export const SCHEMA_VERSION = 2;
const arr = (v: unknown) => (Array.isArray(v) ? v : []);

/** Lleva un registro guardado con un esquema antiguo al actual. Devuelve changed=false si no hubo cambios. */
export function migrateRecord(store: string, rec: any, from: number): { rec: any; changed: boolean } {
  if (!rec || rec.deleted || from >= SCHEMA_VERSION) return { rec, changed: false };
  const r = { ...rec };
  if (store === "items") {
    r.colors = arr(r.colors); r.seasons = arr(r.seasons); r.styles = arr(r.styles);
    r.wornCount = Number.isFinite(r.wornCount) ? r.wornCount : 0;
    r.formality = Math.min(5, Math.max(1, Math.round(Number(r.formality) || 3)));
    for (const k of ["name", "category", "subcategory", "pattern", "material", "fit", "notes"]) r[k] = typeof r[k] === "string" ? r[k] : "";
  } else if (store === "outfits") {
    r.itemIds = arr(r.itemIds); r.missing = arr(r.missing); r.stylingTips = arr(r.stylingTips); r.worn = arr(r.worn);
    r.score = Number.isFinite(r.score) ? r.score : 0;
  } else if (store === "profile") {
    if (r.id === "pref") { r.likes = arr(r.likes); r.dislikes = arr(r.dislikes); }
    if (r.id === "body") { r.measures = r.measures && typeof r.measures === "object" ? r.measures : {}; r.ratios = r.ratios && typeof r.ratios === "object" ? r.ratios : {}; }
  }
  return { rec: r, changed: JSON.stringify(r) !== JSON.stringify(rec) };
}

/** Campos que existen solo en este dispositivo y no se sincronizan ni exportan. */
export function stripLocal<T extends Record<string, any>>(r: T): T {
  if (!r || !("thumb" in r || "thumbOf" in r)) return r;
  const { thumb: _t, thumbOf: _o, ...rest } = r as any;
  return rest;
}

/** Fusión por campo de dos versiones del mismo registro editadas en dispositivos distintos. */
export function mergeRecords<T extends { id: string; updatedAt: number; deleted?: boolean }>(a: T, b: T, now = Date.now()): T {
  const [older, newer] = a.updatedAt <= b.updatedAt ? [a, b] : [b, a];
  if (newer.deleted) return { ...newer };
  if (older.deleted) return { ...newer }; // la edición más nueva "revive" el registro
  const out: any = { ...older, ...newer };
  for (const k of Object.keys(older)) if ((newer as any)[k] === undefined) out[k] = (older as any)[k];
  for (const k of ["wornCount", "lastWorn"]) {
    const x = (older as any)[k], y = (newer as any)[k];
    if (typeof x === "number" || typeof y === "number") out[k] = Math.max(Number(x) || 0, Number(y) || 0);
  }
  for (const k of ["worn"]) {
    const x = (older as any)[k], y = (newer as any)[k];
    if (Array.isArray(x) || Array.isArray(y)) out[k] = [...new Set([...arr(x), ...arr(y)])].sort((p: any, q: any) => p - q);
  }
  out.updatedAt = Math.max(a.updatedAt, b.updatedAt, now);
  return out;
}

export function greeting(hour: number) {
  return hour < 6 ? "Buenas noches" : hour < 13 ? "Buenos días" : hour < 20 ? "Buenas tardes" : "Buenas noches";
}

/** Prendas sin usar hace `days` días (o nunca) para sugerir rotación. */
export function stale<T extends { lastWorn?: number; updatedAt: number; wornCount: number }>(items: T[], days = 30, now = Date.now()): T[] {
  return items.filter((i) => now - (i.lastWorn ?? i.updatedAt) > days * 864e5);
}

/** Limita cuántas tareas async corren a la vez (evita 429 con cargas múltiples). */
export function createLimiter(max: number) {
  let active = 0;
  const waiting: (() => void)[] = [];
  const next = () => { active--; waiting.shift()?.(); };
  return async function limit<T>(fn: () => Promise<T>): Promise<T> {
    if (active >= max) await new Promise<void>((r) => waiting.push(r));
    active++;
    try { return await fn(); } finally { next(); }
  };
}

/** ¿Toca recordar un respaldo? Hay datos y el último respaldo tiene más de `days` días (o no existe). */
export function backupDue(count: number, last: number, now = Date.now(), days = 14) {
  return count > 0 && (!last || now - last > days * 86400_000);
}

/** Hash FNV-1a de 32 bits (+ largo) para identificar una imagen sin guardarla. */
export function hashStr(str: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36) + "-" + str.length.toString(36);
}

/** Agrega `key` al historial LRU (más reciente al final) y devuelve las claves que sobran. */
export function lruTrim(order: string[], key: string, max: number): { order: string[]; drop: string[] } {
  const next = order.filter((k) => k !== key).concat(key);
  const drop = next.length > max ? next.slice(0, next.length - max) : [];
  return { order: next.slice(drop.length), drop };
}

/** ¿Las dos fechas caen el mismo día (hora local)? */
export function sameDay(a: number, b: number) {
  const x = new Date(a), y = new Date(b);
  return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate();
}

/** Momento en que se creó un registro, leído de su id (`uid()` empieza con Date.now() en base 36). */
export function createdFromId(id: string): number | undefined {
  if (typeof id !== "string" || id.length < 8) return undefined;
  const t = parseInt(id.slice(0, -6), 36);
  return Number.isFinite(t) && t > 1.5e12 && t < 4.1e12 ? t : undefined;
}

/** Prendas para salir, en buen estado, que llevan mucho sin usarse: candidatas a donar o pasar a la casa. */
export function idleItems<T extends { id: string; lastWorn?: number; wornCount: number; usage?: string; condition?: string; category: string }>(items: T[], now = Date.now(), wornDays = 180, newDays = 90): { item: T; why: string }[] {
  const out: { item: T; why: string }[] = [];
  for (const i of items) {
    if (i.usage === "casa" || i.condition === "deteriorada" || i.condition === "manchada" || i.condition === "desgastada" || i.category === "underwear") continue; // las dañadas ya salen en su propia lista
    if (i.lastWorn) {
      const d = Math.floor((now - i.lastWorn) / 864e5);
      if (d > wornDays) out.push({ item: i, why: `Sin usar hace ${d >= 365 ? `más de ${Math.floor(d / 365)} año${d >= 730 ? "s" : ""}` : `${Math.floor(d / 30)} meses`}` });
    } else if (!i.wornCount) {
      const c = createdFromId(i.id);
      if (c && now - c > newDays * 864e5) out.push({ item: i, why: `Nunca usada desde que la agregaste (${Math.floor((now - c) / 864e5 / 30)} meses)` });
    }
  }
  return out.sort((a, b) => (a.item.lastWorn ?? 0) - (b.item.lastWorn ?? 0));
}

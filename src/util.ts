// Pure helpers (no DOM / no storage) so they can be unit-tested.
export const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

/** Valida un respaldo JSON antes de importarlo. Lanza Error con mensaje en español. */
export function validateBackup(json: any, storeNames: readonly string[], maxRecords = 20000) {
  if (!json || typeof json !== "object" || json.app !== "armario-ia") throw new Error("Este archivo no es un respaldo de Armario IA.");
  if (typeof json.version === "number" && json.version > 1) throw new Error("El respaldo es de una versión más nueva. Actualiza la app e inténtalo otra vez.");
  if (!json.data || typeof json.data !== "object") throw new Error("El respaldo está vacío o dañado.");
  let n = 0;
  for (const s of storeNames) {
    const arr = json.data[s];
    if (arr === undefined) continue;
    if (!Array.isArray(arr)) throw new Error("El respaldo está dañado.");
    for (const r of arr) {
      if (!r || typeof r.id !== "string" || !r.id || typeof r.updatedAt !== "number") throw new Error("El respaldo contiene registros no válidos.");
      if (++n > maxRecords) throw new Error("El respaldo es demasiado grande.");
    }
  }
}

/** Traduce errores técnicos a mensajes claros para la persona. */
export function friendlyError(e: any, online = true): string {
  const msg = String(e?.message ?? e ?? "");
  if (!online || /failed to fetch|networkerror|load failed|network request failed/i.test(msg)) return "Sin conexión. Revisa tu internet e inténtalo de nuevo.";
  if (e?.name === "AbortError" || e?.name === "TimeoutError") return "Tardó demasiado en responder. Inténtalo otra vez.";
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

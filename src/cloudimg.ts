// Fotos fuera de la tabla: al sincronizar, cada imagen (dataURL) se sube una sola vez al bucket privado
// `armario-fotos` en la carpeta del usuario y en la fila queda solo una referencia `sbimg:<sha256>.<ext>`.
// Al bajar, la referencia se cambia de nuevo por la imagen: primero desde el registro local (mismo hash),
// y si no está, desde el bucket. Así la base de datos no se llena con fotos (plan gratis: 500 MB).

export const BUCKET = "armario-fotos";
const MIN_LEN = 1024; // imágenes muy chicas (iconos) se quedan dentro del registro
const DATA_RE = /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/;
const REF_RE = /^sbimg:([0-9a-f]{64})\.(png|jpg|webp|gif)$/;
const EXT: Record<string, string> = { png: "png", jpeg: "jpg", webp: "webp", gif: "gif" };
const MIME: Record<string, string> = { png: "image/png", jpg: "image/jpeg", webp: "image/webp", gif: "image/gif" };

export const isImgRef = (v: unknown): v is string => typeof v === "string" && REF_RE.test(v);
const isBigData = (v: unknown): v is string => typeof v === "string" && v.length >= MIN_LEN && DATA_RE.test(v);

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Bytes de un dataURL base64. */
export function bytesOf(dataUrl: string): Uint8Array {
  const bin = atob(dataUrl.slice(dataUrl.indexOf(",") + 1));
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
}
/** dataURL desde los bytes de una referencia (siempre igual para los mismos bytes). */
export function dataUrlOf(ref: string, bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${mimeOf(ref)};base64,${btoa(bin)}`;
}

/** Referencia de una imagen: `sbimg:<sha256 de sus bytes>.<ext>`. */
export async function refOf(dataUrl: string): Promise<string> {
  const ext = EXT[/^data:image\/(\w+);/.exec(dataUrl)![1]];
  return `sbimg:${await sha256Hex(bytesOf(dataUrl))}.${ext}`;
}

/** Ruta en el bucket para una referencia: `<userId>/<hash>.<ext>`. Rechaza cualquier otra forma. */
export function pathOf(userId: string, ref: string): string {
  const m = REF_RE.exec(ref);
  if (!m || !/^[0-9a-f-]{36}$/i.test(userId)) throw new Error("Referencia de imagen no válida");
  return `${userId}/${m[1]}.${m[2]}`;
}
export const mimeOf = (ref: string) => MIME[REF_RE.exec(ref)![2]];

function mapStrings(v: any, f: (s: string) => string): any {
  if (typeof v === "string") return f(v);
  if (Array.isArray(v)) return v.map((x) => mapStrings(x, f));
  if (v && typeof v === "object") { const o: any = {}; for (const k of Object.keys(v)) o[k] = mapStrings(v[k], f); return o; }
  return v;
}
function eachString(v: any, f: (s: string) => void) {
  if (typeof v === "string") f(v);
  else if (Array.isArray(v)) v.forEach((x) => eachString(x, f));
  else if (v && typeof v === "object") for (const k of Object.keys(v)) eachString(v[k], f);
}

/**
 * Copia del registro con cada imagen grande cambiada por su referencia. `upload(ref, dataUrl)` se llama
 * una vez por imagen distinta; si lanza, el registro no se sube (la sincronización lo reintenta).
 */
export async function offloadImgs<T>(rec: T, upload: (ref: string, dataUrl: string) => Promise<void>): Promise<T> {
  const refs = new Map<string, string>();
  const tasks: Promise<void>[] = [];
  const seen = new Set<string>();
  eachString(rec, (s) => { if (isBigData(s) && !seen.has(s)) { seen.add(s); tasks.push(refOf(s).then((r) => { refs.set(s, r); })); } });
  await Promise.all(tasks);
  for (const [data, ref] of refs) await upload(ref, data);
  return mapStrings(rec, (s) => refs.get(s) ?? s);
}

/**
 * Copia del registro remoto con cada referencia cambiada por la imagen. Usa primero las imágenes del
 * registro local (`local`, mismo hash) y si falta alguna la pide con `download(ref)`.
 */
export async function restoreImgs<T>(remote: T, local: unknown, download: (ref: string) => Promise<Uint8Array>): Promise<T> {
  const need = new Set<string>();
  eachString(remote, (s) => { if (isImgRef(s)) need.add(s); });
  if (!need.size) return remote;
  const have = new Map<string, string>();
  const locals: string[] = [];
  eachString(local, (s) => { if (isBigData(s)) locals.push(s); });
  for (const s of locals) { const r = await refOf(s); if (need.has(r)) have.set(r, s); }
  for (const r of need) {
    if (have.has(r)) continue;
    const bytes = await download(r);
    if (`sbimg:${await sha256Hex(bytes)}` !== r.slice(0, r.lastIndexOf("."))) throw new Error("Una foto bajada de la nube no coincide con su referencia");
    have.set(r, dataUrlOf(r, bytes));
  }
  return mapStrings(remote, (s) => have.get(s) ?? s);
}


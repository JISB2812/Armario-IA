// Optional cloud sync between devices (APK <-> Chrome) using the user's own Supabase project.
// Local-first: IndexedDB is the source of truth on each device; records merge by last-write-wins.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { settings, all, getRaw, put, STORE_NAMES, onChange, type Rec, type StoreName } from "./db";
import { mergeRecords, stripLocal } from "./util";
import { BUCKET, offloadImgs, restoreImgs, pathOf, mimeOf, bytesOf } from "./cloudimg";

// Se puede volver a ejecutar: solo crea lo que falta y no toca otras tablas del proyecto.
export const SETUP_SQL = `create table if not exists public.armario_records (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  store text not null,
  id text not null,
  updated_at bigint not null,
  data jsonb not null,
  primary key (user_id, store, id)
);
alter table public.armario_records enable row level security;
alter table public.armario_records force row level security;
drop policy if exists "own rows" on public.armario_records;
create policy "own rows" on public.armario_records for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
revoke all on public.armario_records from anon;
grant select, insert, update, delete on public.armario_records to authenticated;

-- Fotos: bucket privado, cada usuario solo usa la carpeta con su id
insert into storage.buckets (id, name, public) values ('armario-fotos', 'armario-fotos', false)
  on conflict (id) do nothing;
drop policy if exists "armario fotos propias" on storage.objects;
create policy "armario fotos propias" on storage.objects for all to authenticated
  using (bucket_id = 'armario-fotos' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'armario-fotos' and (storage.foldername(name))[1] = (select auth.uid())::text);`;

let sb: SupabaseClient | null = null;
let busy = false;
let timer: any;
type State = "off" | "out" | "ok" | "sync" | "err";
let stateCb: (s: State, msg?: string) => void = () => {};
export const onSyncState = (f: typeof stateCb) => (stateCb = f);

// Valores por defecto en compilación (opcional): VITE_SUPABASE_URL / VITE_SUPABASE_KEY. Los ajustes del usuario tienen prioridad.
const ENV = (import.meta as any).env || {};
export function supaConf() {
  const s = settings();
  return { url: s.sbUrl || ENV.VITE_SUPABASE_URL || "", key: s.sbKey || ENV.VITE_SUPABASE_KEY || "" };
}
/** Proyecto incluido al compilar (si hay). Sirve para volver a él cuando el equipo tiene otro guardado en Ajustes. */
export function builtInConf() { return { url: ENV.VITE_SUPABASE_URL || "", key: ENV.VITE_SUPABASE_KEY || "" }; }
export function supa() {
  const { url, key } = supaConf();
  if (!url || !key) return null;
  if (!sb) sb = createClient(url, key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
  return sb;
}
export function resetClient() { sb = null; }
/** Al cambiar de proyecto: la próxima sincronización sube todo lo de este equipo, no solo lo cambiado. */
export function cambioDeProyecto() { localStorage.removeItem(LAST); localStorage.removeItem(SUBIDAS); bucketOff = false; resetClient(); }

export async function session() {
  const c = supa();
  if (!c) return null;
  return (await c.auth.getSession()).data.session;
}
export async function signIn(email: string, password: string, create: boolean) {
  const c = supa();
  if (!c) throw new Error("Configura URL y anon key de Supabase");
  const r = create ? await c.auth.signUp({ email, password }) : await c.auth.signInWithPassword({ email, password });
  if (r.error) throw r.error;
  if (create && !r.data.session) return "confirm";
  await syncNow();
  return "ok";
}
export async function signInGoogle() {
  const c = supa();
  if (!c) throw new Error("Configura URL y anon key de Supabase");
  const { error } = await c.auth.signInWithOAuth({ provider: "google", options: { redirectTo: location.origin + location.pathname } });
  if (error) throw error;
}
export async function resetPassword(email: string) {
  const c = supa();
  if (!c) throw new Error("Configura URL y anon key de Supabase");
  if (!email) throw new Error("Escribe tu correo");
  const { error } = await c.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
  if (error) throw error;
}
// Al volver de Google / enlace de correo: sincroniza en cuanto hay sesión.
export function watchAuth() {
  supa()?.auth.onAuthStateChange((ev) => { if (ev === "SIGNED_IN") { syncNow().catch(() => {}); window.dispatchEvent(new Event("armario-synced")); } });
}
/** Borra TODAS las filas de este usuario en su Supabase (no toca los datos locales). */
export async function wipeCloud() {
  const c = supa();
  const ses = await session();
  if (!c || !ses) throw new Error("Inicia sesión para borrar tus datos de la nube");
  const { error } = await c.from("armario_records").delete().eq("user_id", ses.user.id);
  if (error) throw error;
  await borrarFotos(c, ses.user.id, () => true).catch((e) => { if (!sinBucket(e)) throw e; });
  localStorage.removeItem(SUBIDAS);
  localStorage.setItem(LAST, String(Date.now())); // solo subirá cambios nuevos; cierra sesión para dejar de sincronizar
}
export async function signOut() { await supa()?.auth.signOut(); stateCb("out"); }

const LAST = "armario-lastsync";
const SUBIDAS = "armario-fotos-subidas"; // referencias ya subidas al bucket desde este dispositivo
let bucketOff = false; // el proyecto no tiene el bucket: las fotos viajan dentro del registro, como antes

function subidas(): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(SUBIDAS) || "[]")); } catch { return new Set(); }
}
function marcarSubida(set: Set<string>, ref: string) {
  set.add(ref);
  const arr = [...set].slice(-5000);
  try { localStorage.setItem(SUBIDAS, JSON.stringify(arr)); } catch { /* sin espacio: solo se volverá a intentar */ }
}
const sinBucket = (e: any) => /bucket not found/i.test(String(e?.message || e)) || e?.statusCode === "404" || e?.status === 404;

/** Lista las fotos de la carpeta del usuario en el bucket y borra las que `borrar(nombre)` indique. Devuelve cuántas borró. */
async function borrarFotos(c: SupabaseClient, userId: string, borrar: (nombre: string) => boolean): Promise<number> {
  const quitar: string[] = [];
  for (let off = 0; ; off += 1000) {
    const { data, error } = await c.storage.from(BUCKET).list(userId, { limit: 1000, offset: off });
    if (error) throw error;
    for (const f of data || []) if (f.name && borrar(f.name)) quitar.push(`${userId}/${f.name}`);
    if (!data || data.length < 1000) break;
  }
  for (let i = 0; i < quitar.length; i += 100) {
    const { error } = await c.storage.from(BUCKET).remove(quitar.slice(i, i + 100));
    if (error) throw error;
  }
  return quitar.length;
}

/**
 * Borra del bucket las fotos que ya no usa ningún registro de la nube (prendas borradas, fotos cambiadas).
 * Revisa todas las filas de la nube, no solo las de este equipo, para no quitar fotos que otro equipo usa.
 */
export async function limpiarFotos(): Promise<number> {
  const c = supa();
  const ses = await session();
  if (!c || !ses) throw new Error("Inicia sesión para limpiar las fotos de la nube");
  await syncNow();   // primero sube lo pendiente de este equipo
  const usadas = new Set<string>();
  for (let from = 0; ; from += 500) {
    const { data, error } = await c.from("armario_records").select("data").range(from, from + 499);
    if (error) throw error;
    for (const row of data || []) JSON.stringify(row.data).replace(/sbimg:([0-9a-f]{64}\.(?:png|jpg|webp|gif))/g, (_m, n) => { usadas.add(n); return ""; });
    if (!data || data.length < 500) break;
  }
  const n = await borrarFotos(c, ses.user.id, (nombre) => !usadas.has(nombre));
  localStorage.removeItem(SUBIDAS);
  return n;
}

/** Sube cada foto nueva al bucket y devuelve el registro con referencias. Sin bucket, lo deja como está. */
export async function paraSubir(c: SupabaseClient, userId: string, rec: Rec, hechas: Set<string>): Promise<Rec> {
  if (bucketOff) return rec;
  try {
    return await offloadImgs(rec, async (ref, data) => {
      if (hechas.has(ref)) return;
      const { error } = await c.storage.from(BUCKET).upload(pathOf(userId, ref), new Blob([bytesOf(data) as BlobPart], { type: mimeOf(ref) }), { contentType: mimeOf(ref), upsert: false });
      if (error && !/already exists|duplicate/i.test(error.message)) throw error;
      marcarSubida(hechas, ref);
    });
  } catch (e) {
    if (sinBucket(e)) { bucketOff = true; return rec; }
    throw e;
  }
}
/** Cambia las referencias de fotos del registro remoto por las imágenes (del registro local o del bucket). */
export async function alBajar(c: SupabaseClient, userId: string, remote: Rec, local: Rec | undefined): Promise<Rec> {
  return restoreImgs(remote, local, async (ref) => {
    const { data, error } = await c.storage.from(BUCKET).download(pathOf(userId, ref));
    if (error || !data) throw error || new Error("No se pudo bajar una foto");
    return new Uint8Array(await data.arrayBuffer());
  });
}
export async function syncNow(): Promise<string> {
  const c = supa();
  if (!c) { stateCb("off"); return "off"; }
  const ses = await session();
  if (!ses) { stateCb("out"); return "out"; }
  if (busy) return "busy";
  busy = true;
  stateCb("sync");
  try {
    const last = Number(localStorage.getItem(LAST) || 0);
    const started = Date.now();
    // pull remote changes
    let pulled = 0;
    for (let from = 0; ; from += 200) {
      const { data, error } = await c.from("armario_records").select("store,id,updated_at,data").gt("updated_at", last).order("updated_at").range(from, from + 199);
      if (error) throw error;
      for (const row of data || []) {
        const store = row.store as StoreName;
        if (!STORE_NAMES.includes(store)) continue;
        const cur = await getRaw<Rec>(store, row.id);
        const remote = await alBajar(c, ses.user.id, row.data as Rec, cur);
        if (!cur) { await put(store, remote, { silent: true, keepTime: true }); pulled++; }
        else if (cur.updatedAt > last && cur.updatedAt !== row.updated_at) {
          // editado en ambos dispositivos desde el último sync: fusión por campo (se vuelve a subir)
          await put(store, mergeRecords(cur, remote), { silent: true, keepTime: true }); pulled++;
        } else if (cur.updatedAt < row.updated_at) { await put(store, remote, { silent: true, keepTime: true }); pulled++; }
      }
      if (!data || data.length < 200) break;
    }
    // push local changes
    let pushed = 0;
    const hechas = subidas();
    for (const store of STORE_NAMES) {
      const recs = (await all<Rec>(store, true)).filter((r) => r.updatedAt > last);
      for (let i = 0; i < recs.length; i += 20) {
        const batch = [];
        for (const r of recs.slice(i, i + 20)) batch.push({ store, id: r.id, updated_at: r.updatedAt, data: await paraSubir(c, ses.user.id, stripLocal(r), hechas) });
        const { error } = await c.from("armario_records").upsert(batch, { onConflict: "user_id,store,id" });
        if (error) throw error;
        pushed += batch.length;
      }
    }
    localStorage.setItem(LAST, String(started - 5000));
    stateCb("ok", `↑${pushed} ↓${pulled}`);
    if (pulled) window.dispatchEvent(new Event("armario-synced"));
    return `ok ↑${pushed} ↓${pulled}`;
  } catch (e: any) {
    stateCb("err", e.message);
    throw e;
  } finally {
    busy = false;
  }
}

let fails = 0;
const trySync = () => syncNow().then(() => { fails = 0; }).catch(() => { fails++; });
export function startAutoSync() {
  watchAuth();
  // Los cambios hechos sin conexión quedan pendientes (se envía todo lo posterior al último sync) y se reintentan al volver la red.
  window.addEventListener("online", () => { fails = 0; trySync(); });
  onChange(() => { clearTimeout(timer); timer = setTimeout(trySync, 2500); });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") trySync(); });
  let tick = 0;
  setInterval(() => { if (navigator.onLine && ++tick >= Math.min(2 ** fails, 30)) { tick = 0; trySync(); } }, 60_000); // backoff exponencial tras fallos
  trySync();
}

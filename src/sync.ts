// Optional cloud sync between devices (APK <-> Chrome) using the user's own Supabase project.
// Local-first: IndexedDB is the source of truth on each device; records merge by last-write-wins.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { settings, all, getRaw, put, STORE_NAMES, onChange, type Rec, type StoreName } from "./db";
import { mergeRecords, stripLocal } from "./util";

export const SETUP_SQL = `create table if not exists public.armario_records (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  store text not null,
  id text not null,
  updated_at bigint not null,
  data jsonb not null,
  primary key (user_id, store, id)
);
alter table public.armario_records enable row level security;
create policy "own rows" on public.armario_records
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);`;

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
export function supa() {
  const { url, key } = supaConf();
  if (!url || !key) return null;
  if (!sb) sb = createClient(url, key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
  return sb;
}
export function resetClient() { sb = null; }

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
  localStorage.setItem(LAST, String(Date.now())); // solo subirá cambios nuevos; cierra sesión para dejar de sincronizar
}
export async function signOut() { await supa()?.auth.signOut(); stateCb("out"); }

const LAST = "armario-lastsync";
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
        const cur = await getRaw(store, row.id);
        const remote = row.data as Rec;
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
    for (const store of STORE_NAMES) {
      const recs = (await all<Rec>(store, true)).filter((r) => r.updatedAt > last);
      for (let i = 0; i < recs.length; i += 20) {
        const batch = recs.slice(i, i + 20).map((r) => ({ store, id: r.id, updated_at: r.updatedAt, data: stripLocal(r) }));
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

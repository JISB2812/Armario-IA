import { esc, friendlyError } from "./util";
// MediaPipe (pesado) se carga solo cuando se usa
type V = typeof import("./vision");
const vis = () => import("./vision");
export const fileToImage = async (...a: Parameters<V["fileToImage"]>) => (await vis()).fileToImage(...a);
export const normalizeFile = async (...a: Parameters<V["normalizeFile"]>) => (await vis()).normalizeFile(...a);
export const crop = async (...a: Parameters<V["crop"]>) => (await vis()).crop(...a);
export const scanBody = async (...a: Parameters<V["scanBody"]>) => (await vis()).scanBody(...a);
export const scanFace = async (...a: Parameters<V["scanFace"]>) => (await vis()).scanFace(...a);
export const sampleColors = async (...a: Parameters<V["sampleColors"]>) => (await vis()).sampleColors(...a);
declare const __APP_VERSION__: string;
export const $ = <T extends HTMLElement = HTMLElement>(s: string, r: ParentNode = document) => r.querySelector(s) as T;
export const $$ = <T extends HTMLElement = HTMLElement>(s: string, r: ParentNode = document) => [...r.querySelectorAll(s)] as T[];
export const app = $("#app");

export const buzz = (ms = 12) => { try { navigator.vibrate?.(ms); } catch {} };
export function toast(msg: string, ms = 2600, action?: { label: string; fn: () => void }) {
  const t = $("#toast");
  t.textContent = msg;
  if (action) {
    const b = document.createElement("button");
    b.textContent = action.label; b.className = "tact";
    b.onclick = () => { t.classList.remove("on"); action.fn(); };
    t.append(" ", b);
  }
  t.classList.toggle("act", !!action);
  t.classList.add("on");
  clearTimeout((t as any)._t);
  (t as any)._t = setTimeout(() => t.classList.remove("on"), action ? Math.max(ms, 6000) : ms);
}
export const loading = (msg: string) => `<div class="load" role="status"><div class="spin"></div>${esc(msg)}</div><div class="skel" aria-hidden="true"><i></i><i></i></div>`;
export async function guard<T>(el: HTMLElement | null, msg: string, fn: () => Promise<T>): Promise<T | undefined> {
  const prev = el?.innerHTML;
  if (el) el.innerHTML = loading(msg);
  try {
    return await fn();
  } catch (e: any) {
    console.error(e);
    const m = friendlyError(e, navigator.onLine);
    if (el) el.innerHTML = `<div class="card warn">⚠️ ${esc(m)}</div>`;
    else toast("⚠️ " + m, 4500);
    void prev;
    return undefined;
  }
}
export function pickFiles(opts: { multiple?: boolean; capture?: boolean } = {}): Promise<File[]> {
  return new Promise((res) => {
    const i = document.createElement("input");
    i.type = "file";
    i.accept = "image/*";
    if (opts.multiple) i.multiple = true;
    if (opts.capture) i.setAttribute("capture", "environment");
    i.onchange = () => res([...(i.files || [])]);
    i.click();
  });
}
export function modal(html: string) {
  const m = document.createElement("div");
  m.className = "modal";
  m.setAttribute("role", "dialog");
  m.setAttribute("aria-modal", "true");
  m.innerHTML = `<div><div class="grab" aria-hidden="true"></div>${html}</div>`;
  const sheet = m.firstElementChild as HTMLElement, grab = $(".grab", m) as HTMLElement;
  let y0 = 0, dy = 0;
  grab.style.touchAction = "none";
  grab.addEventListener("pointerdown", (e) => { y0 = e.clientY; dy = 0; grab.setPointerCapture(e.pointerId); });
  grab.addEventListener("pointermove", (e) => { if (!grab.hasPointerCapture(e.pointerId)) return; dy = Math.max(0, e.clientY - y0); sheet.style.transform = `translateY(${dy}px)`; sheet.style.animation = "none"; });
  grab.addEventListener("pointerup", () => { if (dy > 90) m.remove(); else { sheet.style.transform = ""; sheet.style.animation = ""; } });
  const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") m.remove(); };
  document.addEventListener("keydown", onKey);
  new MutationObserver(() => { if (!m.isConnected) document.removeEventListener("keydown", onKey); }).observe(document.body, { childList: true });
  m.addEventListener("click", (e) => { if (e.target === m) m.remove(); });
  document.body.appendChild(m);
  return m;
}
export const swatches = (cs: { name: string; hex: string }[] = []) => cs.map((c) => `<span class="chip"><span class="sw" style="background:${esc(c.hex)}"></span>${esc(c.name)}</span>`).join("");
export const list = (a: string[] = []) => (a.length ? `<ul>${a.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : "");

export const seg = (cur: string) => `<div class="seg"><a href="#/cuerpo" class="${cur === "cuerpo" ? "on" : ""}">Cuerpo</a><a href="#/pelo" class="${cur === "pelo" ? "on" : ""}">Pelo</a></div>`;

// Estado compartido entre pantallas
export const S: { pendingAdd: boolean; pendingMust: any; installEvt: any } = { pendingAdd: false, pendingMust: null, installEvt: null };
let renderImpl: () => Promise<void> = async () => {};
export const setRender = (f: () => Promise<void>) => { renderImpl = f; };
export const render = () => renderImpl();
export const standalone = () => matchMedia("(display-mode: standalone)").matches || (navigator as any).standalone;
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); S.installEvt = e; });
export async function installApp() { if (!S.installEvt) return; S.installEvt.prompt(); await S.installEvt.userChoice.catch(() => {}); S.installEvt = null; render(); }

/** Visor de foto a pantalla completa: toca para cerrar, doble toque o pellizco para acercar. */
export function viewPhoto(src: string, alt = "") {
  const v = document.createElement("div");
  v.className = "viewer";
  v.setAttribute("role", "dialog");
  v.setAttribute("aria-label", "Foto ampliada");
  v.innerHTML = `<img src="${src}" alt="${alt.replace(/"/g, "&quot;")}"><button class="btn sec sm vx" aria-label="Cerrar">✕</button>`;
  const img = v.querySelector("img") as HTMLImageElement;
  let z = 1;
  img.ondblclick = (e) => { e.stopPropagation(); z = z > 1 ? 1 : 2.5; img.style.transform = `scale(${z})`; };
  v.onclick = (e) => { if (e.target !== img || z === 1) v.remove(); };
  const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { v.remove(); document.removeEventListener("keydown", onKey); } };
  document.addEventListener("keydown", onKey);
  document.body.appendChild(v);
  return v;
}

/** Pide aceptar una sola vez que las fotos del cuerpo/rostro se envían al proveedor de IA. */
export function photoConsent(): boolean {
  if (localStorage.getItem("armario-photo-ok")) return true;
  const ok = confirm("Para este análisis se enviará tu foto al proveedor de IA que elegiste (Google o Anthropic). No se guarda en nuestros servidores. ¿Continuar?");
  if (ok) localStorage.setItem("armario-photo-ok", "1");
  return ok;
}

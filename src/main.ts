import "./styles.css";
import { all, put, getRec, remove, uid, settings, saveSettings, exportAll, importAll, wipeAll, requestPersistence, runMigrations, onChange, type Item, type Inventory, type InvSnap, type Outfit, type Body, type Face, type Pref } from "./db";
import * as AI from "./ai";
import * as G from "./garment";
import { sanitizeBox } from "./garment";
import { makeThumb, outfitCollage } from "./img";
import { icon } from "./icons";
import { esc, friendlyError, weatherDesc, cacheGet, cacheSet, formatBytes, greeting, stale, backupDue } from "./util";
// MediaPipe (pesado) se carga solo cuando se usa
type V = typeof import("./vision");
const vis = () => import("./vision");
const fileToImage = async (...a: Parameters<V["fileToImage"]>) => (await vis()).fileToImage(...a);
const normalizeFile = async (...a: Parameters<V["normalizeFile"]>) => (await vis()).normalizeFile(...a);
const crop = async (...a: Parameters<V["crop"]>) => (await vis()).crop(...a);
const scanBody = async (...a: Parameters<V["scanBody"]>) => (await vis()).scanBody(...a);
const scanFace = async (...a: Parameters<V["scanFace"]>) => (await vis()).scanFace(...a);
const sampleColors = async (...a: Parameters<V["sampleColors"]>) => (await vis()).sampleColors(...a);
import { sortByLayer } from "./stylist";
import { previewHair, tryOnOutfit } from "./gen";
import { SETUP_SQL, signInGoogle, resetPassword, supaConf, signIn, signOut, wipeCloud, syncNow, session, startAutoSync, onSyncState, resetClient } from "./sync";

declare const __APP_VERSION__: string;
const $ = <T extends HTMLElement = HTMLElement>(s: string, r: ParentNode = document) => r.querySelector(s) as T;
const $$ = <T extends HTMLElement = HTMLElement>(s: string, r: ParentNode = document) => [...r.querySelectorAll(s)] as T[];
const app = $("#app");

const buzz = (ms = 12) => { try { navigator.vibrate?.(ms); } catch {} };
function toast(msg: string, ms = 2600, action?: { label: string; fn: () => void }) {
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
const loading = (msg: string) => `<div class="load" role="status"><div class="spin"></div>${esc(msg)}</div><div class="skel" aria-hidden="true"><i></i><i></i></div>`;
async function guard<T>(el: HTMLElement | null, msg: string, fn: () => Promise<T>): Promise<T | undefined> {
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
function pickFiles(opts: { multiple?: boolean; capture?: boolean } = {}): Promise<File[]> {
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
function modal(html: string) {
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
const swatches = (cs: { name: string; hex: string }[] = []) => cs.map((c) => `<span class="chip"><span class="sw" style="background:${esc(c.hex)}"></span>${esc(c.name)}</span>`).join("");
const list = (a: string[] = []) => (a.length ? `<ul>${a.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : "");

// ======================= ROUTER =======================
const seg = (cur: string) => `<div class="seg"><a href="#/cuerpo" class="${cur === "cuerpo" ? "on" : ""}">Cuerpo</a><a href="#/pelo" class="${cur === "pelo" ? "on" : ""}">Pelo</a></div>`;
const routes: Record<string, () => Promise<void>> = { inicio, cuerpo, armario, inventario, outfits, pelo, ajustes };
// Renders en serie y solo el último gana: cambiar rápido de pestaña nunca deja una pantalla vieja encima.
let rid = 0;
let running: Promise<void> = Promise.resolve();
function render(): Promise<void> {
  const my = ++rid;
  running = running.then(() => (my === rid ? renderNow() : undefined)).catch((e) => console.error(e));
  return running;
}
async function renderNow() {
  const r = (location.hash.replace(/^#\//, "").split("/")[0] || "inicio") as keyof typeof routes;
  $$("#tabs a").forEach((a) => { const on = a.dataset.t === r || a.dataset.alt === r; a.classList.toggle("on", on); on ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"); });
  window.scrollTo(0, 0);
  $("#gear").classList.toggle("on", r === "ajustes");
  await (routes[r] || inicio)();
  app.classList.remove("enter"); void app.offsetWidth; app.classList.add("enter");
}
window.addEventListener("hashchange", render);
window.addEventListener("armario-synced", () => { if (!document.querySelector(".modal")) render(); });

// ======================= INICIO =======================
let pendingAdd = false;
let installEvt: any = null;
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvt = e; });
const standalone = () => matchMedia("(display-mode: standalone)").matches || (navigator as any).standalone;
async function installApp() { if (!installEvt) return; installEvt.prompt(); await installEvt.userChoice.catch(() => {}); installEvt = null; render(); }

async function inicio() {
  const s = settings();
  const items = await all<Item>("items");
  const body = await getRec<Body>("profile", "body");
  const face = await getRec<Face>("profile", "face");
  const outs = await all<Outfit>("outfits");
  const steps = [
    [AI.hasKey(), "Conecta tu IA con una key gratuita de Google (1 min)", "#/ajustes", "gear"],
    [!!body, "Escanea tu cuerpo para crear tu molde", "#/cuerpo", "user"],
    [items.length >= 5, `Agrega al menos 5 prendas (${Math.min(items.length, 5)}/5)`, "#/armario", "shirt"],
    [!!face, "Analiza tu rostro para cortes de pelo", "#/pelo", "scissors"],
  ] as const;
  const done = steps.filter((x) => x[0]).length;
  const needBackup = backupDue(items.length, Number(localStorage.getItem("armario-backup") || 0));
  const saved = outs.filter((o) => o.saved);
  const old = stale(items.filter((i) => i.category !== "accessory"), 30).sort((a, b) => (a.lastWorn ?? a.updatedAt) - (b.lastWorn ?? b.updatedAt)).slice(0, 4);
  const now = new Date();
  app.innerHTML = `
  <h1>${greeting(now.getHours())}</h1>
  <p class="sub">${esc(now.toLocaleDateString("es", { weekday: "long", day: "numeric", month: "long" }))}</p>
  <div class="card hero">
    <div class="wx small mut" id="wxl"></div>
    <h3 style="margin-top:8px">¿Qué me pongo hoy?</h3>
    <p class="small mut">La IA combina tu armario con el clima y lo que aprendió de tus gustos.</p>
    <button class="btn wide" id="today" style="margin-top:8px">${icon("sparkle")} Outfit para hoy</button>
    <div id="todayOut"></div>
  </div>
  ${done < steps.length ? `<div class="card"><div class="row sb"><h3 style="margin:0">Configura tu estilista</h3><div class="ring" style="--p:${(done / steps.length) * 100}" aria-label="${done} de ${steps.length}"><span>${done}/${steps.length}</span></div></div>
    <div style="margin-top:6px">${steps.map((x) => `<a class="step ${x[0] ? "done" : ""}" href="${x[2]}"><span class="dot">${icon("check", 14)}</span><span style="flex:1">${x[1]}</span>${icon("chevron", 16)}</a>`).join("")}</div></div>` : ""}
  ${needBackup ? `<a class="card warn" href="#/ajustes" style="display:block;text-decoration:none;color:inherit"><b>Haz un respaldo de tus prendas</b><p class="small mut" style="margin:4px 0 0">Tus datos viven solo en este dispositivo. Descarga un respaldo en Ajustes para no perderlos.</p></a>` : ""}
  <div class="qa-grid">
    <a class="qa" id="qaAdd" href="#/armario">${icon("camera", 22)}Agregar ropa</a>
    <a class="qa" href="#/outfits">${icon("sparkle", 22)}Crear outfits</a>
    <a class="qa" href="#/cuerpo">${icon("user", 22)}Mi molde</a>
    <a class="qa" href="#/pelo">${icon("scissors", 22)}Cortes de pelo</a>
    ${installEvt && !standalone() ? `<a class="qa" id="qaInst" href="#/inicio" style="grid-column:1/-1">${icon("download", 22)}Instalar en este dispositivo</a>` : ""}
  </div>
  <div class="kpis" style="margin-top:12px"><div class="kpi"><b>${items.length}</b><span>prendas</span></div><div class="kpi"><b>${saved.length}</b><span>outfits guardados</span></div><div class="kpi"><b>${items.reduce((n, i) => n + i.wornCount, 0)}</b><span>usos</span></div></div>
  ${old.length ? `<h2>Redescubre tu ropa</h2><p class="small mut" style="margin-top:-4px">Llevan más de 30 días sin usarse.</p><div class="grid" id="old" style="grid-template-columns:repeat(4,1fr);gap:8px"></div>` : ""}
  ${body?.analysis ? `<div class="card"><h3>Tu paleta</h3>${swatches(body.analysis.palette)}</div>` : ""}
  ${saved.length ? `<h2>Guardados recientes</h2><div id="recent"></div>` : ""}`;
  $("#qaAdd").onclick = () => { pendingAdd = true; };
  $("#qaInst") && ($("#qaInst").onclick = (e) => { e.preventDefault(); installApp(); });
  const oldEl = $("#old");
  if (oldEl) old.forEach((i) => { const d = document.createElement("div"); d.className = "item"; d.innerHTML = `<img src="${i.thumb || i.img}" alt="${esc(i.name)}" loading="lazy">`; d.onclick = () => itemModal(i); oldEl.appendChild(d); });
  const rec = $("#recent");
  if (rec) { const map = new Map(items.map((i) => [i.id, i])); saved.slice(0, 3).forEach((o) => rec.appendChild(outfitCard(o, map))); }
  // clima: solo en caché o con ciudad guardada (no pide ubicación sin que lo pidas)
  const wxl = $("#wxl");
  const showWx = (w: string) => { wxl.innerHTML = w ? `${icon("sun", 18)}<span>${esc(w)}</span>` : ""; };
  const cached = cacheGet(localStorage.getItem("armario-weather"), 6 * 3600_000);
  if (cached) showWx(cached);
  else if (s.city) weather().then(showWx).catch(() => {});
  else { wxl.innerHTML = `<button class="btn sm sec" id="wxb">${icon("sun", 16)} Ver el clima de hoy</button>`; $("#wxb").onclick = async () => { wxl.textContent = "Buscando clima…"; showWx((await weather().catch(() => "")) || ""); if (!wxl.innerHTML) toast("No pude obtener el clima. Agrega tu ciudad en Ajustes."); }; }
  $("#today").onclick = async () => {
    const box = $("#todayOut");
    await guard(box, "Revisando el clima y tu armario…", async () => {
      const w = await weather().catch(() => "");
      const r = await AI.suggestOutfits({ occasion: "día a día", weather: w, mood: "", count: 1 });
      const map = new Map(items.map((i) => [i.id, i]));
      box.innerHTML = "";
      for (const o of r.outfits) box.appendChild(outfitCard(await saveOutfit(o, false), map));
    });
  };
}

// ======================= WEATHER =======================
async function weather(): Promise<string> {
  const hit = cacheGet(localStorage.getItem("armario-weather"), 30 * 60_000);
  if (hit) return hit;
  try {
    const w = await weatherLive();
    if (w) localStorage.setItem("armario-weather", cacheSet(w));
    return w;
  } catch (e) {
    return cacheGet(localStorage.getItem("armario-weather"), 6 * 3600_000) || ""; // sin red: último clima conocido
  }
}
async function weatherLive(): Promise<string> {
  let lat: number, lon: number, place = "";
  try {
    const p = await new Promise<GeolocationPosition>((res, rej) => navigator.geolocation.getCurrentPosition(res, rej, { timeout: 8000, maximumAge: 3600_000 }));
    lat = p.coords.latitude; lon = p.coords.longitude;
  } catch {
    const city = settings().city;
    if (!city) return "";
    const g = await (await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=es`)).json();
    if (!g.results?.length) return "";
    lat = g.results[0].latitude; lon = g.results[0].longitude; place = g.results[0].name;
  }
  const d = await (await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=1`)).json();
  const c = d.current, dy = d.daily;
  const code = c.weather_code;
  const desc = weatherDesc(code);
  return `${place ? place + ": " : ""}${Math.round(c.temperature_2m)}°C ahora (sensación ${Math.round(c.apparent_temperature)}°C), ${desc}, viento ${Math.round(c.wind_speed_10m)} km/h; hoy mín ${Math.round(dy.temperature_2m_min[0])}° / máx ${Math.round(dy.temperature_2m_max[0])}°, prob. lluvia ${dy.precipitation_probability_max[0]}%`;
}

// ======================= CUERPO =======================
async function cuerpo() {
  const b = (await getRec<Body>("profile", "body")) || ({ id: "body", updatedAt: 0, heightCm: 170, sex: "hombre", measures: {}, ratios: {}, shape: "" } as Body);
  const pref = (await getRec<Pref>("profile", "pref")) || ({ id: "pref", updatedAt: 0, summary: "", likes: [], dislikes: [], style: "", budget: "", notes: "" } as Pref);
  let front = b.front, side = b.side;
  app.innerHTML = `
  ${seg("cuerpo")}<h1>Tu molde corporal</h1>
  <details class="more"><summary>📸 Cómo tomar las fotos</summary><div class="card warn small"> cuerpo entero de cabeza a pies, cámara a la altura del ombligo a ~2,5 m, fondo despejado, buena luz, ropa ajustada, brazos un poco separados del cuerpo (pose en A). La foto lateral (de perfil) mejora mucho los contornos. Las medidas son estimaciones (±3–6 cm), no reemplazan una huincha.</div></details>
  <div class="card">
    <div class="row"><div style="flex:1"><label>Altura (cm)</label><input id="h" type="number" value="${b.heightCm}"></div>
    <div style="flex:1"><label>Sexo</label><select id="sex">${["hombre", "mujer", "otro"].map((x) => `<option ${b.sex === x ? "selected" : ""}>${x}</option>`).join("")}</select></div></div>
    <div class="row" style="margin-top:10px">
      <button class="btn sec" id="pf">📷 Foto frontal ${front ? "✅" : ""}</button>
      <button class="btn sec" id="ps">📷 Foto de perfil ${side ? "✅" : ""}</button>
    </div>
    <div class="molde" id="thumbs" style="margin-top:10px">${front ? `<img src="${front}">` : ""}${side ? `<img src="${side}">` : ""}</div>
    <button class="btn wide" id="scan" style="margin-top:10px">◎ Escanear y crear molde</button>
  </div>
  <div id="res"></div>
  <details class="more"><summary>Mis preferencias de estilo</summary>
  <div class="card">
    <label>Estilo que te gusta o al que aspiras</label><input id="pStyle" value="${esc(pref.style)}" placeholder="ej: smart casual, minimalista, streetwear">
    <label>Me gusta (separado por comas)</label><input id="pLikes" value="${esc(pref.likes.join(", "))}" placeholder="ej: colores tierra, jeans rectos, zapatillas blancas">
    <label>No me gusta</label><input id="pDis" value="${esc(pref.dislikes.join(", "))}" placeholder="ej: estampados grandes, skinny">
    <label>Colores favoritos (los prioriza)</label><input id="pFav" value="${esc((pref.favColors || []).join(", "))}" placeholder="ej: azul marino, beige, verde oliva">
    <label>Colores que evito (nunca los usa)</label><input id="pAvoid" value="${esc((pref.avoidColors || []).join(", "))}" placeholder="ej: naranja, rosado">
    <div class="row"><div style="flex:1"><label>Capas</label><select id="pLay">${[["poco", "Pocas"], ["normal", "Normal"], ["capas", "Muchas (camisa abierta, overshirt)"]].map(([v, l]) => `<option value="${v}" ${(pref.layering || "normal") === v ? "selected" : ""}>${l}</option>`).join("")}</select></div>
    <div style="flex:1"><label>Estilo</label><select id="pBold">${[["clasico", "Clásico / neutro"], ["equilibrado", "Equilibrado"], ["atrevido", "Atrevido / con color"]].map(([v, l]) => `<option value="${v}" ${(pref.boldness || "equilibrado") === v ? "selected" : ""}>${l}</option>`).join("")}</select></div></div>
    <label>Ocasiones frecuentes (atajos en Outfits)</label><input id="pOcc" value="${esc((pref.occasions || []).join(", "))}" placeholder="ej: oficina, universidad, gym, asado">
    <label>Presupuesto para compras</label><input id="pBud" value="${esc(pref.budget)}" placeholder="ej: medio, prefiero liquidaciones">
    <label>Notas (trabajo, rutina, clima de tu ciudad…)</label><textarea id="pNotes">${esc(pref.notes)}</textarea>
    <button class="btn sec wide" id="pSave" style="margin-top:10px">Guardar preferencias</button>
    ${pref.aiProfile ? `<p class="small mut" style="margin-top:10px"><b>Lo que la IA aprendió de ti:</b> ${esc(pref.aiProfile)}</p>` : ""}
  </div></details>`;
  const thumbs = () => ($("#thumbs").innerHTML = `${front ? `<img src="${front}">` : ""}${side ? `<img src="${side}">` : ""}`);
  $("#pf").onclick = async () => { const [f] = await pickFiles({ capture: true }); if (f) { front = (await fileToImage(f, 1280)).url; thumbs(); $("#pf").textContent = "📷 Foto frontal ✅"; } };
  $("#ps").onclick = async () => { const [f] = await pickFiles({ capture: true }); if (f) { side = (await fileToImage(f, 1280)).url; thumbs(); $("#ps").textContent = "📷 Foto de perfil ✅"; } };
  $("#pSave").onclick = async () => {
    const sp = (v: string) => v.split(",").map((x) => x.trim()).filter(Boolean);
    Object.assign(pref, { style: $<HTMLInputElement>("#pStyle").value, likes: sp($<HTMLInputElement>("#pLikes").value), dislikes: sp($<HTMLInputElement>("#pDis").value), budget: $<HTMLInputElement>("#pBud").value, favColors: sp($<HTMLInputElement>("#pFav").value), avoidColors: sp($<HTMLInputElement>("#pAvoid").value), layering: $<HTMLSelectElement>("#pLay").value as any, boldness: $<HTMLSelectElement>("#pBold").value as any, occasions: sp($<HTMLInputElement>("#pOcc").value), notes: $<HTMLTextAreaElement>("#pNotes").value });
    await put("profile", pref);
    toast("Preferencias guardadas");
  };
  const show = (bb: Body, quality: string[] = []) => {
    const a = bb.analysis;
    $("#res").innerHTML = `
    <div class="card"><h3>Molde</h3><div class="molde">${bb.moldeFront ? `<img src="${bb.moldeFront}">` : ""}${bb.moldeSide ? `<img src="${bb.moldeSide}">` : ""}</div>
    ${quality.map((q) => `<p class="small" style="color:var(--acc2)">• ${esc(q)}</p>`).join("")}
    <h3>Medidas estimadas</h3><div class="stat">${Object.entries(bb.measures).map(([k, v]) => `<span>${esc(k.replace("_", " "))}</span><span>${v} cm</span>`).join("")}</div>
    <h3>Proporciones</h3><div class="stat">${Object.entries(bb.ratios).map(([k, v]) => `<span>${esc(k.replace("_", " / "))}</span><span>${v}</span>`).join("")}</div>
    <p style="margin-top:8px">Forma calculada: <b>${esc(bb.shape)}</b> ${bb.skinHex ? `· Piel <span class="sw" style="background:${bb.skinHex}"></span>` : ""} ${bb.hairHex ? `· Pelo <span class="sw" style="background:${bb.hairHex}"></span>` : ""}</p>
    <button class="btn wide" id="ana" style="margin-top:10px">✦ ${a ? "Rehacer" : "Hacer"} análisis de imagen con IA</button></div>
    <div id="anaOut">${a ? bodyAnalysisHtml(a) : ""}</div>`;
    $("#ana").onclick = () => guard($("#anaOut"), "La IA está analizando tu cuerpo, colorimetría y proporciones…", async () => {
      bb.analysis = await AI.analyzeBody(bb);
      await put("profile", bb);
      $("#anaOut").innerHTML = bodyAnalysisHtml(bb.analysis);
    });
  };
  if (b.updatedAt) show(b);
  $("#scan").onclick = async () => {
    if (!front) return toast("Primero toma la foto frontal");
    const h = Number($<HTMLInputElement>("#h").value);
    if (!(h > 100 && h < 230)) return toast("Ingresa tu altura en cm");
    await guard($("#res"), "Detectando tu pose y silueta en el dispositivo…", async () => {
      const sex = $<HTMLSelectElement>("#sex").value;
      const r = await scanBody(front!, side || null, h, sex);
      const col = await sampleColors(front!).catch(() => ({} as any));
      const nb: Body = { ...b, heightCm: h, sex, front, side, moldeFront: r.molde, moldeSide: r.moldeSide, measures: r.measures, ratios: r.ratios, shape: r.shape, skinHex: col.skinHex, hairHex: col.hairHex, analysis: undefined };
      await put("profile", nb);
      show(nb, r.quality);
    });
  };
}
function bodyAnalysisHtml(a: any) {
  return `<div class="card"><h3>${esc(a.bodyType)}</h3><p>${esc(a.summary)}</p><p class="mut">${esc(a.proportions)}</p>
  <h3>Colorimetría</h3><p class="kv">Subtono: <b>${esc(a.undertone)}</b> · Estación: <b>${esc(a.colorSeason)}</b></p>
  <p class="small mut">Te favorecen:</p>${swatches(a.palette)}<p class="small mut" style="margin-top:6px">Evitar cerca del rostro:</p>${swatches(a.avoidColors)}
  <h3>Reglas de calce</h3>${list(a.fitRules)}<h3>Prendas clave</h3>${list(a.keyPieces)}<h3>Evitar</h3>${list(a.avoid)}
  <h3>Tallas aproximadas</h3><p>${esc(a.sizeHints)}</p><p class="small mut">Confiabilidad: ${esc(a.confidence)}</p></div>`;
}

// ======================= ARMARIO =======================
let catFilter = "all";
let sleepSub: "all" | AI.SleepKind = "all";
let sortBy = "recent";
async function armario() {
  const items = await all<Item>("items");
  const cats = ["all", ...(items.some((i) => i.favorite) ? ["fav"] : []), ...(items.some((i) => i.review) ? ["rev"] : []), ...(items.some((i) => i.usage === "casa") ? ["casa"] : []), ...AI.CATS.filter((c) => items.some((i) => i.category === c))];
  if (!cats.includes(catFilter)) catFilter = "all";
  app.innerHTML = `
  <div class="row sb"><h1>Armario</h1><span class="pill acc">${items.length} prendas</span></div>
  <p class="sub">Fotografía varias prendas juntas: la IA las separa, cataloga y evalúa su estado. <a href="#/inventario">Ver inventario →</a></p>
  <label class="row" style="margin:0 0 8px;gap:8px;font-weight:500"><input type="checkbox" id="auto" style="width:auto;min-height:0" ${localStorage.getItem("armario-auto") === "1" ? "checked" : ""}> Guardar todo automáticamente (las dudosas quedan "por revisar")</label>
  <button class="btn fab" id="addC">${icon("plus")} Agregar ropa</button>
  <div class="row" style="flex-wrap:nowrap"><input id="q" type="search" aria-label="Buscar prendas" placeholder="Buscar prendas…" style="flex:1"><select id="so" aria-label="Ordenar" style="width:auto;flex:none">${[["recent", "Recientes"], ["worn", "Más usadas"], ["old", "Menos usadas"], ["name", "A–Z"]].map(([v, l]) => `<option value="${v}" ${sortBy === v ? "selected" : ""}>${l}</option>`).join("")}</select></div>
  <div class="chips" role="tablist">${cats.map((c) => `<span class="chip ${catFilter === c ? "on" : ""}" role="tab" tabindex="0" aria-selected="${catFilter === c}" data-c="${c}">${icon(c === "fav" ? "heart" : c === "casa" ? "home" : c === "rev" ? "check" : c, 16)}${c === "all" ? "Todo" : c === "fav" ? "Favoritas" : c === "rev" ? "Por revisar (" + items.filter((i) => i.review).length + ")" : c === "casa" ? "Para la casa" : AI.CAT_ES[c]}</span>`).join("")}</div>
  ${catFilter === "rev" ? `<button class="btn sec sm" id="revAll" style="margin-bottom:8px">Marcar todas como revisadas</button>` : ""}
  ${catFilter === "sleepwear" ? `<div class="chips" role="tablist" aria-label="Tipo de pijama">${(["all", "polera", "pantalon", "conjunto", "otro"] as const).filter((k) => k === "all" || items.some((i) => i.category === "sleepwear" && AI.sleepKind(i) === k)).map((k) => `<span class="chip small ${sleepSub === k ? "on" : ""}" role="tab" tabindex="0" aria-selected="${sleepSub === k}" data-s="${k}">${k === "all" ? "Todos" : AI.SLEEP_ES[k] + " (" + items.filter((i) => i.category === "sleepwear" && AI.sleepKind(i) === k).length + ")"}</span>`).join("")}</div>` : ""}
  <div id="scanOut"></div>
  <div class="grid" id="grid" style="margin-top:10px"></div>`;
  const draw = () => {
    const q = $<HTMLInputElement>("#q").value.toLowerCase();
    const g = $("#grid");
    g.innerHTML = "";
    const sorters: Record<string, (a: Item, b: Item) => number> = { recent: () => 0, worn: (a, b) => b.wornCount - a.wornCount, old: (a, b) => (a.lastWorn ?? 0) - (b.lastWorn ?? 0) || a.wornCount - b.wornCount, name: (a, b) => a.name.localeCompare(b.name, "es") };
    [...items].sort(sorters[sortBy]).filter((i) => (catFilter === "all" || (catFilter === "fav" ? i.favorite : catFilter === "casa" ? i.usage === "casa" : catFilter === "rev" ? i.review : i.category === catFilter)) && (catFilter !== "sleepwear" || sleepSub === "all" || AI.sleepKind(i) === sleepSub) && (!q || JSON.stringify([i.name, i.subcategory, i.colors, i.material, i.styles, i.pattern]).toLowerCase().includes(q))).forEach((i) => {
      const d = document.createElement("div");
      d.className = "item";
      d.innerHTML = `<img src="${i.thumb || i.img}" loading="lazy" decoding="async" alt="${esc(i.name)}"><span class="cat">${AI.CAT_ES[i.category] || ""}${i.category === "sleepwear" ? " · " + AI.SLEEP_ES[AI.sleepKind(i)] : ""}${i.usage === "casa" ? " · 🏠 casa" : ""}${i.review ? " · ❓ revisar" : ""}${i.condition === "manchada" || i.condition === "deteriorada" ? " · ⚠ " + i.condition : ""}</span>${i.wornCount ? `<span class="tag">${icon("check", 12)}${i.wornCount}</span>` : ""}<div class="meta"><b>${i.favorite ? "★ " : ""}${esc(i.name)}</b>${swatches(i.colors.slice(0, 2)).replace(/chip/g, "chip small")}</div>`;
      d.onclick = () => itemModal(i);
      g.appendChild(d);
    });
    if (!items.length) g.innerHTML = `<div class="card empty" style="grid-column:1/-1"><div class="big">${icon("shirt", 30)}</div><p><b>Tu armario está vacío</b></p><p class="small mut">Toca «＋ Agregar ropa» y fotografía varias prendas juntas: la IA las separa y cataloga.</p></div>`;
    else if (!g.children.length) g.innerHTML = `<p class="mut" style="grid-column:1/-1">Sin resultados. Prueba otra búsqueda o categoría.</p>`;
  };
  $$(".chip[data-s]").forEach((c) => { c.onclick = () => { sleepSub = c.dataset.s as any; armario(); }; c.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); c.click(); } }; });
  $$(".chip[data-c]").forEach((c) => { c.onclick = () => { catFilter = c.dataset.c!; sleepSub = "all"; armario(); }; c.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); c.click(); } }; });
  const ra = document.getElementById("revAll"); if (ra) ra.onclick = async () => { for (const i of items.filter((x) => x.review)) { i.review = false; await put("items", i); } catFilter = "all"; armario(); };
  $("#auto").onchange = () => localStorage.setItem("armario-auto", $<HTMLInputElement>("#auto").checked ? "1" : "0");
  $("#so").onchange = () => { sortBy = $<HTMLSelectElement>("#so").value; draw(); };
  document.onkeydown = (e) => { if (e.key === "/" && !(e.target as HTMLElement).matches("input,textarea,select") && location.hash.startsWith("#/armario")) { e.preventDefault(); $("#q").focus(); } };
  backfillThumbs(items).then((n) => { if (n && location.hash.startsWith("#/armario") && !document.querySelector(".modal")) draw(); });
  $("#q").oninput = draw;
  draw();
  const add = async (capture: boolean) => {
    const files = await pickFiles({ multiple: true });
    if (!files.length) return;
    const out = $("#scanOut");
    type St = { f: File; s: "wait" | "run" | "ok" | "err" | "skip"; msg: string; ready?: boolean };
    const q: St[] = files.map((f) => ({ f, s: "wait", msg: "En cola" }));
    let n = 0, cancelled = false;
    const paint = () => {
      const done = q.filter((x) => x.s === "ok" || x.s === "skip").length;
      out.innerHTML = `<div class="card queue"><div class="row sb"><b>Analizando ${done}/${q.length}</b>${q.some((x) => x.s === "wait" || x.s === "run") ? `<button class="btn sec sm" id="qc">Cancelar</button>` : `<button class="btn sec sm" id="qx">Cerrar</button>`}</div>
      <div class="qbar" aria-hidden="true"><i style="width:${Math.round((done / q.length) * 100)}%"></i></div>
      <ul class="qlist">${q.map((x, k) => `<li class="${x.s}"><span class="qi">${x.s === "run" ? `<span class="spin"></span>` : x.s === "ok" ? "✓" : x.s === "err" ? "!" : x.s === "skip" ? "–" : "·"}</span><span class="qn">${esc(x.f.name || `Foto ${k + 1}`)}</span><span class="small mut">${esc(x.msg)}</span>${x.s === "err" ? `<button class="btn sec sm" data-r="${k}">Reintentar</button>` : ""}</li>`).join("")}</ul></div>`;
      const c = out.querySelector<HTMLElement>("#qc"); if (c) c.onclick = () => { cancelled = true; q.forEach((x) => { if (x.s === "wait") { x.s = "skip"; x.msg = "Cancelada"; } }); paint(); };
      const x = out.querySelector<HTMLElement>("#qx"); if (x) x.onclick = () => { armario(); };
      out.querySelectorAll<HTMLElement>("[data-r]").forEach((b) => (b.onclick = async () => { const it = q[Number(b.dataset.r)]; it.s = "wait"; it.msg = "En cola"; cancelled = false; await run(); }));
    };
    const one = async (it: St) => {
      it.s = "run"; it.msg = "Analizando con IA…"; paint();
      try {
        if (!it.ready) { it.f = await normalizeFile(it.f); it.ready = true; }
        const img = await fileToImage(it.f, 1600, 0.92);
        // la IA ve una versión de ~1024 px (más rápido y barato); las cajas se reescalan a la foto completa
        const small = await fileToImage(it.f, 1024, 0.85);
        const warn = await G.photoQuality(small.url).catch(() => [] as string[]);
        const found = await AI.detectItems(small);
        if (!found.length) throw new Error("No encontré prendas. Prueba con más luz y fondo liso.");
        const k = img.w / small.w;
        found.forEach((f) => { f.box = { x: f.box.x * k, y: f.box.y * k, w: f.box.w * k, h: f.box.h * k }; });
        const auto = localStorage.getItem("armario-auto") === "1";
        it.msg = auto ? "Guardando…" : "Revisa y guarda…"; paint();
        const added = await reviewDetected(img.url, img.w, img.h, found, auto);
        n += added; it.s = "ok";
        it.msg = (added ? `${added} prenda(s) guardada(s)` : "Descartada") + (lastSkipped ? ` · ${lastSkipped} repetida(s) omitida(s)` : "") + (warn.length ? ` · ${warn.join(", ")}` : "");
      } catch (e: any) { console.error(e); it.s = "err"; it.msg = friendlyError(e, navigator.onLine); }
      paint();
    };
    const run = async () => {
      for (const it of q) { if (cancelled) break; if (it.s === "wait") await one(it); }
      if (n) { toast(`${n} prenda(s) agregada(s)`); n = 0; if (!q.some((x) => x.s === "err")) { await armario(); return; } }
    };
    paint();
    // Android solo da acceso temporal a las fotos elegidas: se copian a memoria (reducidas) de a una, antes de analizar.
    for (const [k, it] of q.entries()) {
      it.msg = `Preparando ${k + 1}/${q.length}…`; paint();
      try { it.f = await normalizeFile(it.f); it.ready = true; it.msg = "En cola"; }
      catch (e: any) { it.s = "err"; it.msg = friendlyError(e, true); }
    }
    paint();
    await run();
  };
  $("#addC").onclick = () => add(false);
  if (pendingAdd) { pendingAdd = false; add(false); }
}

let lastSkipped = 0;
async function reviewDetected(src: string, imgW: number, imgH: number, found: Awaited<ReturnType<typeof AI.detectItems>>, auto = false): Promise<number> {
  const pref = settings().photoMode;
  lastSkipped = 0;
  const vers = await Promise.all(found.map(async (f) => {
    const box = sanitizeBox(f.box, imgW, imgH);
    const raw = await crop(src, box, 0.05, 1600);
    try { const r = await G.cleanGarment(raw); f.colors = G.mergeColors(r.colors, f.colors); return r.segmented ? { white: r.url, orig: r.orig } : { white: r.orig, orig: undefined as string | undefined }; }
    catch { f.colors = G.mergeColors([], f.colors); return { white: raw, orig: undefined as string | undefined }; }
  }));
  if (settings().detailPass) { try { await AI.refineItems(vers.map((v) => v.white), found); } catch (e) { console.warn("segunda pasada no disponible", e); } }
  const existing = await all<Item>("items");
  const dup = found.map((f) => G.findSimilar(f as any, existing as any) as Item | undefined);
  const mode = found.map((_, i) => (pref === "original" && vers[i].orig ? "original" : "blanco") as "blanco" | "original");
  const shown = (i: number) => (mode[i] === "original" ? vers[i].orig! : vers[i].white);
  if (auto) {
    let n = 0;
    for (const [i, f] of found.entries()) {
      if (dup[i]) { lastSkipped++; continue; }
      const { box: _b, ...rest } = f;
      await put<Item>("items", { ...rest, review: (f.confidence ?? 1) < 0.8 || f.condition === "manchada" || f.condition === "deteriorada", id: uid(), updatedAt: 0, img: shown(i), imgAlt: mode[i] === "original" ? vers[i].white : vers[i].orig, imgMode: mode[i], wornCount: 0 });
      n++;
    }
    return n;
  }
  return new Promise((res) => {
    const m = modal(`<h2>Detecté ${found.length} prenda(s)</h2><p class="small mut">Desmarca las que no quieras y corrige nombres si hace falta.</p>
    <div class="grid">${found.map((f, i) => `<div class="item ${dup[i] ? "" : "sel"}" data-i="${i}"><img src="${shown(i)}" data-im="${i}">${vers[i].orig ? `<button class="btn sec sm" data-tg="${i}" style="position:absolute;top:6px;right:6px;padding:4px 8px;font-size:11px">${mode[i] === "original" ? "Original" : "Fondo blanco"} ⇄</button>` : ""}<div class="meta"><input value="${esc(f.name)}" data-n="${i}" style="padding:6px;font-size:12.5px"><span class="small mut">${AI.CAT_ES[f.category]} · ${esc(f.material)}</span><div>${swatches(f.colors)}</div>${dup[i] ? `<span class="small" style="color:var(--bad)">Parece repetida: ${esc(dup[i]!.name)}</span><br>` : (f.confidence ?? 1) < 0.7 ? `<span class="small mut">IA con dudas: revisa categoría y material</span><br>` : ""}<span class="small ${f.condition === "manchada" || f.condition === "deteriorada" ? "" : "mut"}">${AI.COND_ES[f.condition || "buena"]}${f.conditionNote ? ": " + esc(f.conditionNote) : ""}</span><select data-u="${i}" style="padding:4px;font-size:12px;margin-top:4px"><option value="salir" ${f.usage !== "casa" ? "selected" : ""}>Para salir</option><option value="casa" ${f.usage === "casa" ? "selected" : ""}>Para la casa</option></select></div></div>`).join("")}</div>
    <div class="row" style="margin-top:12px"><button class="btn sec" id="cx">Cancelar</button><button class="btn" id="ok" style="flex:1">Guardar seleccionadas</button></div>`);
    const sel = new Set(found.map((_, i) => i).filter((i) => !dup[i]));
    $$(".item[data-i]", m).forEach((el) => el.addEventListener("click", (e) => {
      if (["INPUT", "SELECT", "OPTION"].includes((e.target as HTMLElement).tagName)) return;
      const i = Number(el.dataset.i);
      sel.has(i) ? sel.delete(i) : sel.add(i);
      el.classList.toggle("sel");
    }));
    $$("[data-tg]", m).forEach((b) => b.addEventListener("click", (e) => {
      e.stopPropagation();
      const i = Number((b as HTMLElement).dataset.tg);
      mode[i] = mode[i] === "blanco" ? "original" : "blanco";
      $<HTMLImageElement>(`[data-im="${i}"]`, m).src = shown(i);
      b.textContent = (mode[i] === "original" ? "Original" : "Fondo blanco") + " ⇄";
    }));
    $("#cx", m).onclick = () => { m.remove(); res(0); };
    $("#ok", m).onclick = async () => {
      for (const i of sel) {
        const f = found[i];
        const { box: _b, ...rest } = f;
        await put<Item>("items", { ...rest, name: $<HTMLInputElement>(`[data-n="${i}"]`, m).value || f.name, usage: $<HTMLSelectElement>(`[data-u="${i}"]`, m).value as "salir" | "casa", id: uid(), updatedAt: 0, img: shown(i), imgAlt: mode[i] === "original" ? vers[i].white : vers[i].orig, imgMode: mode[i], wornCount: 0 });
      }
      m.remove();
      res(sel.size);
    };
  });
}

function itemModal(i: Item) {
  const m = modal(`<img src="${i.img}" style="width:100%;max-height:45vh;object-fit:contain;background:#f3f1ec;border-radius:12px">
  <label>Nombre</label><input id="n" value="${esc(i.name)}">
  <div class="row"><div style="flex:1"><label>Categoría</label><select id="c">${AI.CATS.map((c) => `<option value="${c}" ${c === i.category ? "selected" : ""}>${AI.CAT_ES[c]}</option>`).join("")}</select></div>
  <div style="flex:1"><label>Formalidad (1-5)</label><input id="f" type="number" min="1" max="5" value="${i.formality}"></div></div>
  <div class="row"><div style="flex:1"><label>Estado</label><select id="cd">${AI.CONDITIONS.map((c) => `<option value="${c}" ${(i.condition || "buena") === c ? "selected" : ""}>${AI.COND_ES[c]}</option>`).join("")}</select></div>
  <div style="flex:1"><label>Uso</label><select id="us"><option value="salir" ${i.usage !== "casa" ? "selected" : ""}>Para salir</option><option value="casa" ${i.usage === "casa" ? "selected" : ""}>Para la casa</option></select></div></div>
  <input id="cn" placeholder="Defecto visible (mancha, hoyo, desgaste…)" value="${esc(i.conditionNote || "")}" style="margin-top:6px">
  <details class="more" style="margin-top:8px"><summary>Reevaluar con IA</summary>
    <textarea id="rn" placeholder="Nota para la IA (ej: tiene una mancha de aceite en la manga izquierda)">${esc(i.evalNote || "")}</textarea>
    <div id="rth" class="row" style="margin-top:6px"></div>
    <div class="row" style="margin-top:6px"><button class="btn sec sm" id="rph">📷 Foto de detalle</button><button class="btn sm" id="rgo" style="flex:1">✦ Reevaluar</button></div>
    <div id="rout"></div></details>
  <label>Colores</label><div id="cols"></div><button class="btn sec sm" id="addCol" style="margin-top:6px">+ Color</button>
  <div class="row"><div style="flex:1"><label>Subcategoría</label><input id="sub" list="sbl" value="${esc(i.subcategory)}"><datalist id="sbl"></datalist></div><div style="flex:1"><label>Material</label><input id="mat" value="${esc(i.material)}"></div></div>
  <div class="row"><div style="flex:1"><label>Calce</label><input id="fit" value="${esc(i.fit)}"></div><div style="flex:1"><label>Patrón</label><input id="pat" value="${esc(i.pattern)}"></div></div>
  <label>Temporadas</label><div id="seas">${["primavera", "verano", "otoño", "invierno"].map((t) => `<span class="chip ${i.seasons.includes(t) ? "on" : ""}" data-t="${t}">${t}</span>`).join("")}</div>
  <label>Estilos (separados por coma)</label><input id="sty" value="${esc(i.styles.join(", "))}">
  <p class="small mut" style="margin:6px 0 0">${i.wornCount ? `Usada ${i.wornCount} ${i.wornCount === 1 ? "vez" : "veces"}${i.lastWorn ? ` · última: ${new Date(i.lastWorn).toLocaleDateString("es")}` : ""}` : "Aún sin usar"}</p>
  <label>Notas</label><textarea id="no">${esc(i.notes)}</textarea>
  <div class="row" style="margin-top:12px">
    <button class="btn sec sm" id="fav">${i.favorite ? "★ Favorita" : "☆ Favorita"}</button>
    <button class="btn sec sm" id="worn">✓ La usé hoy</button>
    <button class="btn sec sm" id="mk">✦ Outfits con esta</button>
    <button class="btn bad sm" id="del">Eliminar</button>
  </div>
  <div class="row" style="margin-top:8px"><button class="btn sec sm" id="tgl" style="flex:1;${i.imgAlt ? "" : "display:none"}">🔁 Foto: ${i.imgMode === "original" ? "Original" : "Fondo blanco"} (tocar para cambiar)</button></div>
  <div class="row" style="margin-top:8px"><button class="btn sec sm" id="rep">📷 Cambiar foto</button><button class="btn sec sm" id="cln">✨ Fondo blanco y encuadre</button></div>
  <button class="btn wide" id="sv" style="margin-top:12px">Guardar</button>`);
  $("#cd", m).onchange = () => { const v = $<HTMLSelectElement>("#cd", m).value; if (v === "manchada" || v === "deteriorada") $<HTMLSelectElement>("#us", m).value = "casa"; };
  const sbl = () => { $("#sbl", m).innerHTML = $<HTMLSelectElement>("#c", m).value === "sleepwear" ? ["Polera", "Pantalón", "Conjunto"].map((x) => `<option value="${x}">`).join("") : ""; };
  sbl(); $("#c", m).addEventListener("change", sbl);
  const detail: string[] = [];
  const drawTh = () => { $("#rth", m).innerHTML = detail.map((d, k) => `<span style="position:relative"><img src="${d}" style="width:56px;height:56px;object-fit:cover;border-radius:10px"><button class="btn bad sm" data-rd="${k}" style="position:absolute;top:-6px;right:-6px;padding:0 6px;min-height:0">✕</button></span>`).join(""); $$("[data-rd]", m).forEach((b) => (b.onclick = () => { detail.splice(Number((b as HTMLElement).dataset.rd), 1); drawTh(); })); };
  $("#rph", m).onclick = async () => {
    const fs = await pickFiles({ multiple: true });
    await guard(null, "", async () => { for (const f of fs) { if (detail.length >= 3) { toast("Máximo 3 fotos de detalle"); break; } detail.push((await fileToImage(await normalizeFile(f), 1280, 0.88)).url); } drawTh(); });
  };
  $("#rgo", m).onclick = async () => {
    i.evalNote = $<HTMLTextAreaElement>("#rn", m).value.trim();
    await guard($("#rout", m), "La IA está reevaluando la prenda…", async () => {
      const r = await AI.reassessItem(i, i.evalNote || "", detail);
      $<HTMLSelectElement>("#cd", m).value = r.condition; $<HTMLSelectElement>("#us", m).value = r.condition === "manchada" || r.condition === "deteriorada" ? "casa" : r.usage; $<HTMLInputElement>("#cn", m).value = r.conditionNote;
      $("#rout", m).innerHTML = `<p class="small" style="margin-top:8px"><b>${AI.COND_ES[r.condition]}</b> — ${esc(r.verdict)}</p><p class="small mut">Revisa los campos de arriba y toca Guardar para aplicar.</p>`;
    });
  };
  let cols = i.colors.map((c) => ({ ...c, hex: G.normHex(c.hex) || "#808080" }));
  const drawCols = () => {
    $("#cols", m).innerHTML = cols.map((c, k) => `<div class="row" style="margin-bottom:4px"><input type="color" data-ch="${k}" value="${c.hex}" style="width:48px;padding:2px;flex:none"><input data-cn="${k}" value="${esc(c.name)}" style="flex:1"><button class="btn bad sm" data-cd="${k}">✕</button></div>`).join("");
    $$("[data-ch]", m).forEach((el) => (el.oninput = () => { const k = Number((el as HTMLElement).dataset.ch); cols[k].hex = (el as HTMLInputElement).value; cols[k].name = G.colorName(cols[k].hex); $<HTMLInputElement>(`[data-cn="${k}"]`, m).value = cols[k].name; }));
    $$("[data-cn]", m).forEach((el) => (el.oninput = () => { cols[Number((el as HTMLElement).dataset.cn)].name = (el as HTMLInputElement).value; }));
    $$("[data-cd]", m).forEach((el) => (el.onclick = () => { cols.splice(Number((el as HTMLElement).dataset.cd), 1); drawCols(); }));
  };
  drawCols();
  $("#addCol", m).onclick = () => { cols.push({ name: "Gris", hex: "#808080" }); drawCols(); };
  const seasons = new Set(i.seasons);
  $$("#seas .chip", m).forEach((el) => (el.onclick = () => { const t = (el as HTMLElement).dataset.t!; seasons.has(t) ? seasons.delete(t) : seasons.add(t); el.classList.toggle("on"); }));
  const tgl = $("#tgl", m);
  const tglTxt = () => { tgl.textContent = `🔁 Foto: ${i.imgMode === "original" ? "Original" : "Fondo blanco"} (tocar para cambiar)`; tgl.style.display = i.imgAlt ? "" : "none"; };
  tgl.onclick = () => { const t = i.img; i.img = i.imgAlt!; i.imgAlt = t; i.imgMode = i.imgMode === "original" ? "blanco" : "original"; (m.querySelector("img") as HTMLImageElement).src = i.img; tglTxt(); };
  const setImg = async (r: G.Cleaned) => { i.img = r.segmented ? r.url : i.img; if (r.segmented) { i.imgAlt = r.orig; i.imgMode = "blanco"; } (m.querySelector("img") as HTMLImageElement).src = i.img; tglTxt(); if (r.colors.length) { cols = G.mergeColors(r.colors, []); drawCols(); } if (!r.segmented) toast("No pude separar el fondo; dejé la foto sin cambios"); };
  $("#cln", m).onclick = () => guard(null, "", async () => { await setImg(await G.cleanGarment(i.imgMode === "blanco" && i.imgAlt ? i.imgAlt : i.img)); toast("Fondo limpiado"); });
  $("#rep", m).onclick = async () => { const [f] = await pickFiles(); if (!f) return; await guard(null, "", async () => { const im = await fileToImage(f, 1600, 0.92); await setImg(await G.cleanGarment(im.url)); toast("Foto reemplazada"); }); };
  $("#sv", m).onclick = async () => {
    i.review = false;
    Object.assign(i, { colors: cols.filter((c) => c.name.trim()).map((c) => ({ name: c.name.trim(), hex: c.hex })), subcategory: $<HTMLInputElement>("#sub", m).value, material: $<HTMLInputElement>("#mat", m).value, fit: $<HTMLInputElement>("#fit", m).value, pattern: $<HTMLInputElement>("#pat", m).value, seasons: [...seasons], styles: $<HTMLInputElement>("#sty", m).value.split(",").map((x) => x.trim()).filter(Boolean) });
    Object.assign(i, { condition: $<HTMLSelectElement>("#cd", m).value, usage: $<HTMLSelectElement>("#us", m).value, conditionNote: $<HTMLInputElement>("#cn", m).value, evalNote: $<HTMLTextAreaElement>("#rn", m).value.trim() });
    Object.assign(i, { name: $<HTMLInputElement>("#n", m).value, category: $<HTMLSelectElement>("#c", m).value, formality: Number($<HTMLInputElement>("#f", m).value) || i.formality, notes: $<HTMLTextAreaElement>("#no", m).value });
    await put("items", i); m.remove(); armario();
  };
  $("#fav", m).onclick = async () => { i.favorite = !i.favorite; buzz(); await put("items", i); $("#fav", m).textContent = i.favorite ? "★ Favorita" : "☆ Favorita"; };
  $("#worn", m).onclick = async () => { i.wornCount++; i.lastWorn = Date.now(); await put("items", i); toast("Registrado"); };
  $("#del", m).onclick = async () => {
    const snap = { ...i };
    await remove("items", i.id); m.remove(); armario(); buzz(20);
    toast("Prenda eliminada", 6000, { label: "Deshacer", fn: async () => { await put("items", snap as Item); armario(); } });
  };
  $("#mk", m).onclick = () => { m.remove(); pendingMust = i; location.hash = "#/outfits"; };
}

// Genera miniaturas en segundo plano para prendas sin ellas (no cambia updatedAt: no dispara sync)
async function backfillThumbs(items: Item[]) {
  let n = 0;
  for (const i of items) {
    if (i.thumb && i.thumbOf === i.img.length) continue;
    try { i.thumb = await makeThumb(i.img); i.thumbOf = i.img.length; await put("items", i, { silent: true, keepTime: true }); n++; } catch {}
  }
  return n;
}


// ======================= INVENTARIO =======================
// Cantidades mínimas razonables (heurística local, gratis). Solo cuenta ropa en buen estado.
const TARGETS: { cat: string; min: number; label: string; forGoingOut?: boolean; match?: (i: Item) => boolean }[] = [
  { cat: "top", min: 6, label: "Partes de arriba", forGoingOut: true }, { cat: "bottom", min: 4, label: "Partes de abajo", forGoingOut: true },
  { cat: "outerwear", min: 2, label: "Abrigos / chaquetas", forGoingOut: true }, { cat: "shoes", min: 2, label: "Calzado", forGoingOut: true },
  { cat: "underwear", min: 7, label: "Ropa interior" }, { cat: "sleepwear", min: 2, label: "Pijama · polera", match: (i) => ["polera", "conjunto"].includes(AI.sleepKind(i)) }, { cat: "sleepwear", min: 2, label: "Pijama · pantalón", match: (i) => ["pantalon", "conjunto"].includes(AI.sleepKind(i)) },
];
const usable = (i: Item) => i.condition !== "deteriorada" && i.condition !== "manchada";
function localAdvice(items: Item[]) {
  const replace = items.filter((i) => i.condition === "desgastada" || ((i.category === "underwear" || i.category === "sleepwear") && i.wornCount >= 40));
  const discard = items.filter((i) => i.condition === "deteriorada");
  const stained = items.filter((i) => i.condition === "manchada");
  const missing = TARGETS.map((t) => ({ t, have: items.filter((i) => i.category === t.cat && usable(i) && (!t.forGoingOut || i.usage !== "casa") && (!t.match || t.match(i))).length })).filter((x) => x.have < x.t.min).map((x) => `${x.t.label}: tienes ${x.have}, conviene al menos ${x.t.min}`);
  return { replace, discard, stained, missing };
}
async function inventario() {
  const items = await all<Item>("items");
  const inv = (await getRec<Inventory>("profile", "inventory")) || ({ id: "inventory", updatedAt: 0, snaps: [] } as Inventory);
  const a = localAdvice(items);
  const casa = items.filter((i) => i.usage === "casa").length;
  const byCat = Object.fromEntries(AI.CATS.map((c) => [c, items.filter((i) => i.category === c).length]));
  const unrated = items.filter((i) => !i.condition);
  const row = (i: Item, why: string, acts: string) => `<div class="row" style="flex-wrap:nowrap;align-items:center;margin:6px 0"><img src="${i.thumb || i.img}" style="width:52px;height:52px;object-fit:contain;background:#fff;border-radius:10px;flex:none"><div style="flex:1;min-width:0"><b class="small">${esc(i.name)}</b><div class="small mut">${esc(why)}</div></div>${acts}</div>`;
  app.innerHTML = `
  <div class="row sb"><h1>Inventario</h1><a class="pill acc" href="#/armario">← Armario</a></div>
  <p class="sub">Qué tienes, qué cambiar o botar y qué te falta.</p>
  <div class="card"><div class="row"><span class="pill acc">${items.length} prendas</span><span class="pill">${items.length - casa} para salir</span><span class="pill">${casa} para la casa</span><span class="pill ${a.replace.length + a.discard.length ? "warnp" : ""}">${a.replace.length + a.discard.length} por cambiar/botar</span></div>
  <div style="margin-top:10px">${TARGETS.map((t) => { const have = items.filter((i) => i.category === t.cat && usable(i) && (!t.forGoingOut || i.usage !== "casa") && (!t.match || t.match(i))).length; return `<div class="row sb small" style="margin:3px 0"><span>${t.label}</span><b style="color:${have >= t.min ? "var(--acc2)" : "var(--bad, #c0392b)"}">${have}/${t.min}${have >= t.min ? " ✓" : " · falta"}</b></div>`; }).join("")}</div></div>
  ${unrated.length ? `<div class="card"><p class="small">${unrated.length} prenda(s) aún sin evaluar su estado.</p><button class="btn sec sm" id="assess">🔍 Evaluar estado con IA</button><div id="asOut"></div></div>` : ""}
  ${a.discard.length ? `<div class="card"><h3>Para botar o donar</h3>${a.discard.map((i) => row(i, i.conditionNote || "Deteriorada", `<button class="btn bad sm" data-del="${i.id}">Botar</button>`)).join("")}</div>` : ""}
  ${a.stained.length ? `<div class="card"><h3>Manchadas / sucias</h3>${a.stained.map((i) => row(i, (i.conditionNote || "Manchada") + (i.usage === "casa" ? " · ya es de casa" : ""), i.usage === "casa" ? "" : `<button class="btn sec sm" data-home="${i.id}">Para la casa</button>`)).join("")}</div>` : ""}
  ${a.replace.length ? `<div class="card"><h3>Conviene reemplazar</h3>${a.replace.map((i) => row(i, i.conditionNote || (i.condition === "desgastada" ? "Desgastada" : `Muy usada (${i.wornCount}x)`), `<button class="btn sec sm" data-open="${i.id}">Ver</button>`)).join("")}</div>` : ""}
  ${a.missing.length ? `<div class="card"><h3>Te falta</h3>${list(a.missing)}</div>` : ""}
  <div class="card"><h3>Revisión con IA</h3><p class="small mut">Analiza todo el armario: qué reemplazar, qué botar y qué comprar primero.</p><button class="btn wide" id="rv">✦ Revisar inventario</button><div id="rvOut"></div></div>
  <div class="card"><div class="row sb"><h3 style="margin:0">Historial</h3><button class="btn sec sm" id="snap">Guardar foto de hoy</button></div>
  ${inv.snaps.length ? [...inv.snaps].reverse().map((s, k, arr) => { const prev = arr[k + 1]; const d = prev ? s.total - prev.total : 0; return `<details class="more"><summary>${new Date(s.t).toLocaleDateString("es", { day: "numeric", month: "short", year: "numeric" })} · ${s.total} prendas${prev ? ` (${d >= 0 ? "+" : ""}${d})` : ""}</summary><p class="small">Salir ${s.salir} · Casa ${s.casa} · Por cambiar/botar ${s.replace}</p><p class="small mut">${Object.entries(s.byCat).filter(([, n]) => n).map(([c, n]) => `${AI.CAT_ES[c]}: ${n}`).join(" · ")}</p>${s.missing.length ? `<p class="small">Faltaba:</p>${list(s.missing)}` : ""}${s.discard.length ? `<p class="small">Para botar:</p>${list(s.discard)}` : ""}</details>`; }).join("") : '<p class="small mut">Aún no hay registros. Guarda uno para ir viendo cómo evoluciona tu armario.</p>'}</div>`;

  const save = async (extra: { missing?: string[]; discard?: string[] } = {}) => {
    const snap: InvSnap = { t: Date.now(), total: items.length, salir: items.length - casa, casa, replace: a.replace.length + a.discard.length, byCat, missing: extra.missing || a.missing, discard: extra.discard || a.discard.map((i) => i.name) };
    inv.snaps = [...inv.snaps, snap].slice(-60);
    await put("profile", inv);
  };
  $("#snap").onclick = async () => { await save(); toast("Registro guardado"); inventario(); };
  $$("[data-open]").forEach((el) => (el.onclick = () => { const it = items.find((x) => x.id === (el as HTMLElement).dataset.open); if (it) itemModal(it); }));
  $$("[data-home]").forEach((el) => (el.onclick = async () => { const it = items.find((x) => x.id === (el as HTMLElement).dataset.home)!; it.usage = "casa"; await put("items", it); toast("Marcada para la casa"); inventario(); }));
  $$("[data-del]").forEach((el) => (el.onclick = async () => {
    const it = items.find((x) => x.id === (el as HTMLElement).dataset.del)!; const snap = { ...it };
    await remove("items", it.id); buzz(20); inventario();
    toast("Prenda eliminada", 6000, { label: "Deshacer", fn: async () => { await put("items", snap as Item); inventario(); } });
  }));
  const as = document.getElementById("assess");
  if (as) as.onclick = async () => {
    const out = $("#asOut"); let done = 0;
    for (let k = 0; k < unrated.length; k += 5) {
      const batch = unrated.slice(k, k + 5);
      const ok = await guard(out, `Evaluando ${Math.min(k + 5, unrated.length)}/${unrated.length}…`, async () => {
        for (const r of await AI.assessConditions(batch)) { const it = batch.find((b) => b.id === r.id)!; it.condition = r.condition; it.conditionNote = r.conditionNote; it.usage = r.condition === "manchada" || r.condition === "deteriorada" ? "casa" : r.usage; await put("items", it); done++; }
        return true;
      });
      if (!ok) return;
    }
    toast(`${done} prenda(s) evaluadas`); inventario();
  };
  $("#rv").onclick = () => guard($("#rvOut"), "La IA está revisando tu armario…", async () => {
    const r = await AI.inventoryReview();
    const nm = (id: string) => items.find((x) => x.id === id)?.name || "?";
    await save({ missing: r.missing.map((m) => `${m.item} (${m.priority})`), discard: r.discard.map((d) => nm(d.itemId)) });
    $("#rvOut").innerHTML = `<p style="margin-top:10px">${esc(r.summary)}</p>
    ${r.replace.length ? `<h3>Reemplazar</h3>${list(r.replace.map((x) => `${nm(x.itemId)}: ${x.reason}`))}` : ""}
    ${r.discard.length ? `<h3>Botar o donar</h3>${list(r.discard.map((x) => `${nm(x.itemId)}: ${x.reason}`))}` : ""}
    ${r.missing.length ? `<h3>Te falta</h3>${list(r.missing.map((x) => `[${x.priority}] ${x.item} — ${x.why}`))}` : ""}
    <p class="small mut">Guardado en el historial.</p>`;
  });
}

// ======================= OUTFITS & ESTILOS =======================
let pendingMust: Item | null = null;
let outTab: "crear" | "guardados" | "estilos" = "crear";
async function saveOutfit(o: any, saved: boolean): Promise<Outfit> {
  return put<Outfit>("outfits", { id: uid(), updatedAt: 0, title: o.title, occasion: o.occasion, itemIds: o.itemIds, why: o.why, stylingTips: o.stylingTips, missing: o.missing, score: o.score, openIds: o.openIds, layering: o.layering, colorNote: o.colorNote, saved });
}
function outfitCard(o: Outfit, map: Map<string, Item>) {
  const d = document.createElement("div");
  d.className = "card";
  const its = o.itemIds.map((id) => map.get(id)).filter(Boolean) as Item[];
  const sorted = sortByLayer(its); its.splice(0, its.length, ...sorted);
  const open = new Set(o.openIds || []);
  d.innerHTML = `<div class="row" style="justify-content:space-between"><h3 style="margin:0">${esc(o.title)}</h3><span class="pill acc">${o.score}/10</span></div>
  <p class="small mut">${esc(o.occasion)}</p>
  <div class="fit" style="margin:8px 0">${its.map((i) => `<div><img src="${i.img}"><div class="lbl">${esc(i.name)}${open.has(i.id) ? " · abierta" : ""}</div></div>`).join("")}</div>
  ${o.layering ? `<p class="small"><b>Capas:</b> ${esc(o.layering)}</p>` : ""}${o.colorNote ? `<p class="small mut">Color: ${esc(o.colorNote)}</p>` : ""}
  ${o.tryOnImg ? `<img class="res" src="${o.tryOnImg}" style="margin:8px 0">` : ""}
  <p>${esc(o.why)}</p>${o.stylingTips?.length ? `<details class="more"><summary>Tips de estilo</summary>${list(o.stylingTips)}</details>` : ""}
  ${o.missing?.length ? `<p class="small mut">Lo mejoraría: ${esc(o.missing.join(", "))}</p>` : ""}
  <div class="stars" title="Tu nota enseña a la IA">${[1, 2, 3, 4, 5].map((n) => `<button data-s="${n}" class="${(o.rating || 0) >= n ? "on" : ""}">★</button>`).join("")}</div>
  <input class="fb" placeholder="¿Qué te gustó o no? (la IA aprende de esto)" value="${esc(o.feedback || "")}" style="margin-top:4px">
  <div class="row" style="margin-top:8px">
    <button class="btn sm ${o.saved ? "sec" : ""}" data-a="save">${o.saved ? "✓ Guardado" : "Guardar"}</button>
    <button class="btn sm sec" data-a="worn">Lo usé hoy</button>
    <button class="btn sm sec" data-a="share">📤 Compartir</button>
    <button class="btn sm sec" data-a="try">👤 Probármelo</button>
    <button class="btn sm bad" data-a="del">✕</button>
  </div><div class="tryOut"></div>`;
  $$(".stars button", d).forEach((b) => (b.onclick = async () => {
    o.rating = Number(b.dataset.s); buzz(); b.classList.add("pop");
    o.saved = o.saved || o.rating >= 4;
    await put("outfits", o);
    $$(".stars button", d).forEach((x) => x.classList.toggle("on", Number(x.dataset.s) <= o.rating!));
    maybeLearn();
  }));
  $(".fb", d).onchange = async (e) => { o.feedback = (e.target as HTMLInputElement).value; await put("outfits", o); maybeLearn(); };
  d.addEventListener("click", async (e) => {
    const a = (e.target as HTMLElement).dataset?.a;
    if (!a) return;
    if (a === "save") { buzz(); o.saved = !o.saved; await put("outfits", o); (e.target as HTMLElement).textContent = o.saved ? "✓ Guardado" : "Guardar"; }
    if (a === "worn") {
      o.worn = [...(o.worn || []), Date.now()]; o.saved = true; await put("outfits", o);
      for (const i of its) { i.wornCount++; i.lastWorn = Date.now(); await put("items", i); }
      toast("Registrado en tu historial"); maybeLearn();
    }
    if (a === "del") {
      const snap = { ...o };
      await remove("outfits", o.id); d.remove(); buzz(20);
      toast("Outfit eliminado", 6000, { label: "Deshacer", fn: async () => { await put("outfits", snap as Outfit); render(); } });
    }
    if (a === "share") {
      await guard(null, "", async () => {
        const blob = await outfitCollage(o.title, o.occasion, its.map((i) => ({ src: i.thumb || i.img, label: i.name })));
        const file = new File([blob], "outfit.jpg", { type: "image/jpeg" });
        if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file], title: o.title, text: o.why }); } catch (e: any) { if (e?.name !== "AbortError") throw e; } }
        else { const a = document.createElement("a"); a.href = URL.createObjectURL(file); a.download = "outfit.jpg"; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10_000); toast("Imagen descargada"); }
      });
    }
    if (a === "try") {
      const body = await getRec<Body>("profile", "body");
      if (!body?.front) return toast("Primero escanea tu cuerpo (foto frontal).");
      await guard($(".tryOut", d), "Generando foto tuya con el outfit (fal.ai)…", async () => {
        o.tryOnImg = await tryOnOutfit(body.front!, its.map((i) => ({ img: i.img, name: i.name })));
        await put("outfits", o);
        $(".tryOut", d).innerHTML = `<img class="res" src="${o.tryOnImg}" style="margin-top:8px"><p class="small mut">Imagen generada por IA: referencial, puede alterar detalles.</p>`;
      });
    }
  });
  return d;
}
let learning = false;
async function maybeLearn() {
  const outs = (await all<Outfit>("outfits")).filter((o) => o.rating || o.worn?.length);
  const pref = (await getRec<Pref>("profile", "pref")) || ({ id: "pref", updatedAt: 0, summary: "", likes: [], dislikes: [], style: "", budget: "", notes: "" } as Pref);
  const last = Number(localStorage.getItem("armario-learned") || 0);
  if (learning || outs.length < 3 || outs.length - last < 3 || !AI.hasKey()) return;
  learning = true;
  try {
    const r = await AI.learnTaste();
    if (r) { pref.aiProfile = r.profile; await put("profile", pref); localStorage.setItem("armario-learned", String(outs.length)); toast("✦ La IA actualizó tu perfil de gustos"); }
  } catch (e) { console.warn(e); } finally { learning = false; }
}

async function outfits() {
  const items = await all<Item>("items");
  const map = new Map(items.map((i) => [i.id, i]));
  app.innerHTML = `<h1>Outfits y estilos</h1>
  <div class="chips" role="tablist">${(["crear", "guardados", "estilos"] as const).map((t) => `<span class="chip ${outTab === t ? "on" : ""}" role="tab" tabindex="0" aria-selected="${outTab === t}" data-t="${t}">${{ crear: "Crear", guardados: "Guardados / historial", estilos: "Estilos para mí" }[t]}</span>`).join("")}</div>
  <div id="pane"></div>`;
  $$(".chip[data-t]").forEach((c) => { c.onclick = () => { outTab = c.dataset.t as any; outfits(); }; c.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); c.click(); } }; });
  const pane = $("#pane");
  if (outTab === "crear") {
    const must = pendingMust; pendingMust = null;
    const myOcc = ((await getRec<Pref>("profile", "pref"))?.occasions || []).map((x) => x.trim()).filter(Boolean);
    pane.innerHTML = `<div class="card">
      <label>Ocasión</label><input id="oc" placeholder="ej: oficina, cita, matrimonio de día, carrete, viaje, entrevista">
      <div class="row">${[...new Set([...(myOcc || []), "Trabajo", "Casual finde", "Cita", "Evento formal", "Deporte", "Viaje"])].slice(0, 9).map((x) => `<span class="chip" data-oc="${x}">${x}</span>`).join("")}</div>
      ${must ? `<p class="small">Incluir: <b>${esc(must.name)}</b></p>` : ""}
      <details class="more"><summary>Más opciones</summary>
      <label>Capas hoy</label><select id="ly"><option value="">Según mi preferencia</option><option value="poco">Pocas capas</option><option value="normal">Normal</option><option value="capas">Más capas (camisa abierta, overshirt…)</option></select>
      <label>Clima</label><div class="row"><input id="wx" style="flex:1" placeholder="vacío = automático"><button class="btn sm sec" id="gw">🌤 Auto</button></div>
      <label>Estilo / ánimo (opcional)</label><input id="md" placeholder="ej: elegante pero cómodo, monocromo">
      <label>Cantidad</label><select id="ct"><option>3</option><option>5</option><option>1</option></select></details>
      <button class="btn wide" id="go" style="margin-top:12px">✦ Crear outfits</button></div><div id="out"></div>`;
    $$(".chip[data-oc]").forEach((c) => (c.onclick = () => { $<HTMLInputElement>("#oc").value = c.dataset.oc!; $("#go").click(); }));
    $("#gw").onclick = async () => { $<HTMLInputElement>("#wx").value = "Obteniendo…"; $<HTMLInputElement>("#wx").value = await weather().catch(() => "") || ""; if (!$<HTMLInputElement>("#wx").value) toast("No pude obtener el clima; agrega tu ciudad en Ajustes"); };
    $("#go").onclick = () => guard($("#out"), "La IA está combinando tu armario…", async () => {
      const wx = $<HTMLInputElement>("#wx").value || (await weather().catch(() => ""));
      const lyOv = $<HTMLSelectElement>("#ly").value;
      const r = await AI.suggestOutfits({ layering: lyOv as any, occasion: $<HTMLInputElement>("#oc").value, weather: wx, mood: $<HTMLInputElement>("#md").value, count: Number($<HTMLSelectElement>("#ct").value), mustInclude: must ? [must] : [] });
      const out = $("#out");
      out.innerHTML = "";
      if ((r as any).fallback) toast("IA no disponible; usé el estilista local: " + String((r as any).fallback).slice(0, 80), 7000);
      for (const o of r.outfits) out.appendChild(outfitCard(await saveOutfit(o, false), map));
      if (r.wardrobeGaps.length) out.insertAdjacentHTML("beforeend", `<div class="card"><h3>🛍 Compras que más multiplican tu armario</h3>${list(r.wardrobeGaps)}</div>`);
    });
  } else if (outTab === "guardados") {
    const outs = (await all<Outfit>("outfits")).filter((o) => o.saved || o.worn?.length);
    pane.innerHTML = outs.length ? "" : `<div class="card empty"><div class="big">${icon("sparkle", 30)}</div><p><b>Aún no guardas outfits</b></p><p class="small mut">Crea uno en «Crear» y califícalo con ★: la IA aprende tus gustos.</p></div>`;
    outs.forEach((o) => pane.appendChild(outfitCard(o, map)));
  } else {
    pane.innerHTML = `<div class="card"><label>Enfoque (opcional)</label><input id="fx" placeholder="ej: verme más profesional, look para verano, renovar sin gastar mucho">
    <button class="btn wide" id="st" style="margin-top:10px">✦ Proponer estilos</button></div><div id="sOut"></div>`;
    $("#st").onclick = () => guard($("#sOut"), "Diseñando estilos para ti…", async () => {
      const r = await AI.suggestStyles($<HTMLInputElement>("#fx").value);
      $("#sOut").innerHTML = r.styles.map((s) => `<div class="card"><h3>${esc(s.name)}</h3><p>${esc(s.description)}</p><p class="mut">${esc(s.whyForYou)}</p>
        ${swatches(s.palette)}<h3>Prendas clave</h3>${list(s.keyPieces)}
        ${s.ownedItemIds.length ? `<h3>Ya tienes</h3><div class="fit">${s.ownedItemIds.map((id) => map.get(id)).filter(Boolean).map((i) => `<div><img src="${i!.img}"><div class="lbl">${esc(i!.name)}</div></div>`).join("")}</div>` : ""}
        <h3>Compra después</h3>${list(s.buyNext)}
        <p class="small">${s.references.map((q) => `<a target="_blank" rel="noopener" href="https://www.pinterest.com/search/pins/?q=${encodeURIComponent(q)}">🔎 ${esc(q)}</a>`).join(" · ")}</p></div>`).join("");
    });
  }
}

// ======================= PELO =======================
async function pelo() {
  const f = (await getRec<Face>("profile", "face")) || ({ id: "face", updatedAt: 0, metrics: {}, shapeGuess: "" } as Face);
  app.innerHTML = `${seg("pelo")}<h1>Cortes de pelo</h1>
  <div class="card warn small">📸 Selfie frontal, cara recta, buena luz, sin lentes, pelo despejado de la frente y orejas si es posible.</div>
  <div class="card">
    <div class="row"><button class="btn sec" id="ph">🤳 ${f.photo ? "Cambiar foto" : "Tomar selfie"}</button><button class="btn sec" id="pg">🖼 Galería</button></div>
    <div id="ov" style="margin-top:10px">${f.photo ? `<img class="res" src="${f.photo}" style="max-height:340px;object-fit:contain">` : ""}</div>
    <label>¿Qué buscas? (opcional)</label><input id="wish" placeholder="ej: algo fácil de peinar, más moderno, disimular entradas, dejarme el pelo largo">
    <button class="btn wide" id="an" style="margin-top:10px">✂ Analizar rostro y recomendar cortes</button>
  </div><div id="hOut"></div>`;
  const setPhoto = async (capture: boolean) => {
    const [file] = await pickFiles({ capture });
    if (!file) return;
    await guard($("#ov"), "Midiendo tu rostro en el dispositivo…", async () => {
      const img = await fileToImage(file, 1024);
      const r = await scanFace(img.url);
      Object.assign(f, { photo: img.url, metrics: r.metrics, shapeGuess: r.shapeGuess, analysis: undefined, previews: [] });
      await put("profile", f);
      $("#ov").innerHTML = `<img class="res" src="${r.overlay}" style="max-height:340px;object-fit:contain"><p class="small mut">Forma estimada por geometría: <b>${esc(r.shapeGuess)}</b> · ${Object.entries(r.metrics).map(([k, v]) => `${k.replace("_", "/")}: ${v}`).join(" · ")}</p>`;
    });
  };
  $("#ph").onclick = () => setPhoto(true);
  $("#pg").onclick = () => setPhoto(false);
  const show = () => {
    const a = f.analysis;
    if (!a) return;
    $("#hOut").innerHTML = `<div class="card"><h3>Rostro ${esc(a.faceShape)}</h3><p>${esc(a.features)}</p><p class="mut">Pelo: ${esc(a.hairType)}</p>${a.extras ? `<p class="small">${esc(a.extras)}</p>` : ""}</div>
    ${a.recommendations.map((r: any, i: number) => {
      const pv = f.previews?.find((p) => p.style === r.name);
      return `<div class="card"><div class="row" style="justify-content:space-between"><h3 style="margin:0">${i + 1}. ${esc(r.name)}</h3><span class="pill">${esc(r.difficulty)}</span></div>
      <p>${esc(r.description)}</p><p class="mut">${esc(r.whyItSuits)}</p>
      <h3>Pídelo así</h3><p class="card" style="margin:4px 0;background:var(--card2)">${esc(r.barberInstructions)}</p>
      <p class="small"><b>Mantención:</b> ${esc(r.maintenance)}<br><b>Productos:</b> ${esc(r.products.join(", "))}</p>
      <div class="row"><a class="btn sm sec" target="_blank" rel="noopener" href="https://www.google.com/search?tbm=isch&q=${encodeURIComponent(r.searchQuery)}">🔎 Referencias</a>
      <button class="btn sm sec" data-copy="${i}">📋 Copiar para el barbero</button>
      <button class="btn sm" data-pv="${i}">👤 Verme con este corte</button></div>
      <div class="pv">${pv ? `<img class="res" src="${pv.img}" style="margin-top:8px">` : ""}</div></div>`;
    }).join("")}
    ${a.avoid?.length ? `<div class="card"><h3>Evitar</h3>${list(a.avoid)}</div>` : ""}`;
    $$("[data-copy]").forEach((b) => (b.onclick = () => { const r = a.recommendations[Number(b.dataset.copy)]; navigator.clipboard?.writeText(`${r.name}: ${r.barberInstructions}`); toast("Copiado"); }));
    $$("[data-pv]").forEach((b) => (b.onclick = () => {
      const r = a.recommendations[Number(b.dataset.pv)];
      const box = b.closest(".card")!.querySelector(".pv") as HTMLElement;
      guard(box, "Generando tu foto con este corte (fal.ai)…", async () => {
        const img = await previewHair(f.photo!, r.previewPrompt);
        f.previews = [...(f.previews || []).filter((p) => p.style !== r.name), { style: r.name, img }];
        await put("profile", f);
        box.innerHTML = `<img class="res" src="${img}" style="margin-top:8px"><p class="small mut">Simulación por IA: referencial.</p>`;
      });
    }));
  };
  show();
  $("#an").onclick = () => {
    if (!f.photo) return toast("Primero toma una selfie");
    guard($("#hOut"), "La IA está analizando tu rostro y tipo de pelo…", async () => {
      f.analysis = await AI.analyzeHair(f, $<HTMLInputElement>("#wish").value);
      await put("profile", f);
      show();
    });
  };
}

// ======================= AJUSTES =======================
async function ajustes() {
  const s = settings();
  const ses = await session().catch(() => null);
  const lastBackup = localStorage.getItem("armario-backup") ? new Date(Number(localStorage.getItem("armario-backup"))).toLocaleDateString("es") : "";
  app.innerHTML = `<h1>Ajustes</h1><p class="sub">Todo se guarda solo en tu dispositivo.</p>
  <div class="card"><h3>Apariencia</h3><div class="themes" role="group" aria-label="Tema">${([["auto", "Automático", "sparkle"], ["light", "Claro", "sun"], ["dark", "Oscuro", "moon"]] as const).map(([v, l, ic]) => `<button data-th="${v}" class="${s.theme === v ? "on" : ""}" aria-pressed="${s.theme === v}">${icon(ic, 22)}${l}</button>`).join("")}</div>
    ${installEvt && !standalone() ? `<button class="btn sec wide" id="inst" style="margin-top:10px">${icon("download")} Instalar app en este dispositivo</button>` : ""}
    <button class="btn ghost sm" id="tour" style="margin-top:6px">Ver la bienvenida otra vez</button></div>
  <div class="card"><h3>Motor de IA</h3>
    <label class="row" style="margin:0 0 8px;gap:8px;font-weight:500"><input type="checkbox" id="rk" style="width:auto;min-height:0" ${s.rememberKeys ? "checked" : ""}> Recordar mis claves en este dispositivo</label><p class="small mut" style="margin:0 0 8px">Si lo desmarcas, las claves se borran al cerrar la app y tendrás que volver a ponerlas.</p>
    <label>Proveedor</label><select id="pv" aria-label="Proveedor de IA"><option value="gemini" ${s.provider === "gemini" ? "selected" : ""}>Google Gemini — GRATIS (recomendado)</option><option value="claude" ${s.provider === "claude" ? "selected" : ""}>Anthropic Claude — de pago</option></select>
    <div id="pgem" style="display:${s.provider === "gemini" ? "block" : "none"}">
      <p class="small mut"><b>Cómo obtener tu key gratis (1 min):</b> abre <a target="_blank" rel="noopener" href="https://aistudio.google.com/apikey">aistudio.google.com/apikey</a>, inicia sesión con tu cuenta Google, toca <i>Create API key</i> y pégala aquí. No pide tarjeta.</p>
      <label>API key de Google</label><input id="gk" type="password" value="${esc(s.geminiKey)}" placeholder="AIza…">
      <label>Modelo</label><select id="gm" aria-label="Modelo de Gemini">${AI.GEMINI_MODELS.map(([v, l]) => `<option value="${v}" ${s.geminiModel === v ? "selected" : ""}>${l}</option>`).join("")}</select>
      <p class="small mut">⚠️ En el plan gratuito Google puede usar lo que envíes (incluidas tus fotos) para mejorar sus productos. Si prefieres privacidad total, usa Claude o una cuenta de Google con facturación.</p>
    </div>
    <div id="pcl" style="display:${s.provider === "claude" ? "block" : "none"}">
      <label>API key de Anthropic</label><input id="k" type="password" value="${esc(s.apiKey)}" placeholder="sk-ant-…">
      <p class="small mut">Créala en <a target="_blank" rel="noopener" href="https://platform.claude.com/settings/keys">platform.claude.com → API keys</a> (de pago por uso, sin plan gratis).</p>
      <label>Modelo</label><select id="mo" aria-label="Modelo de Claude">${[["claude-opus-5-5", "Claude Opus 5.5 (mejor calidad)"], ["claude-sonnet-5-5", "Claude Sonnet 5.5 (más barato)"], ["claude-haiku-5-5", "Claude Haiku 5.5 (muy barato)"]].map(([v, l]) => `<option value="${v}" ${s.model === v ? "selected" : ""}>${l}</option>`).join("")}</select>
    </div>
    <label class="row" style="margin:8px 0 0;gap:8px;font-weight:500"><input type="checkbox" id="dp" style="width:auto;min-height:0" ${s.detailPass ? "checked" : ""}> Análisis detallado (segunda pasada por prenda: más preciso, 1 llamada extra por foto)</label>
    <label>Foto de prendas nuevas</label><select id="pm" aria-label="Foto de prendas nuevas"><option value="blanco" ${s.photoMode !== "original" ? "selected" : ""}>Fondo blanco (recomendado)</option><option value="original" ${s.photoMode === "original" ? "selected" : ""}>Foto original</option></select>
    <p class="small mut">Se guardan las dos versiones y puedes alternar en cada prenda.</p>
    <label>Ciudad (para el clima si no das ubicación)</label><input id="ci" value="${esc(s.city)}" placeholder="ej: Santiago">
    <p class="small mut">La key se guarda solo en este dispositivo y se envía únicamente al proveedor elegido. Límite gratis de Google: cupo diario por proyecto; si se agota, espera o vuelve mañana.</p>
    <div class="row" style="margin-top:10px"><button class="btn" id="sv">Guardar</button><button class="btn sec" id="tk">Probar key</button></div>
  </div>
  <details class="more"><summary>Avanzado: imágenes, sincronización, respaldo</summary><div class="card"><h3>Previsualización fotorrealista (opcional)</h3>
    <p class="small mut">La IA de texto analiza pero no genera imágenes, y los modelos de imagen de Google no tienen plan gratis. Para verte con un corte de pelo o un outfit puesto se usa un modelo de imagen de <a target="_blank" rel="noopener" href="https://fal.ai/dashboard/keys">fal.ai</a> (pago por uso, ~US$0,04–0,15 por imagen).</p>
    <label>API key de fal.ai</label><input id="fk" type="password" value="${esc(s.falKey)}" placeholder="opcional">
    <label>Modelo de edición</label><input id="fm" value="${esc(s.falEditModel)}">
    <button class="btn sec" id="sv2" style="margin-top:10px">Guardar</button>
  </div>
  <div class="card"><h3>Sincronización APK ↔ Chrome</h3>
    <p class="small mut">Tus datos viven en cada dispositivo. Para sincronizarlos entre el celular y Chrome usa tu propio proyecto gratuito de <a target="_blank" rel="noopener" href="https://supabase.com/dashboard">Supabase</a>: crea un proyecto, pega este SQL en <i>SQL Editor</i> y copia la <i>Project URL</i> y la <i>anon/publishable key</i> (Project Settings → API). Usa la misma cuenta (correo o Google) en ambos dispositivos. Para Google: Authentication → Providers → Google, y en Authentication → URL Configuration agrega <code>https://jisb2812.github.io/Armario-IA/</code> como Site URL y Redirect URL.</p>
    <details><summary class="small">Ver SQL</summary><textarea readonly style="min-height:180px;font-family:monospace;font-size:12px">${esc(SETUP_SQL)}</textarea></details>
    <label>Project URL</label><input id="su" value="${esc(s.sbUrl || supaConf().url)}" placeholder="https://xxxx.supabase.co">
    <label>Anon / publishable key</label><input id="sk" value="${esc(s.sbKey || supaConf().key)}">
    <button class="btn sec" id="sv3" style="margin-top:10px">Guardar conexión</button>
    <div id="acct" style="margin-top:12px">${ses ? `<p>Conectado como <b>${esc(ses.user.email)}</b></p><div class="row"><button class="btn" id="sn">Sincronizar ahora</button><button class="btn sec" id="so">Cerrar sesión</button></div><button class="btn bad sm" id="wc" style="margin-top:8px">🗑 Borrar mis datos de la nube</button><p class="small mut" style="margin:4px 0 0">Borra lo sincronizado en tu Supabase. Lo de este dispositivo no se toca; los cambios nuevos se seguirán subiendo mientras tengas la sesión abierta.</p>` : supaConf().url ? `<button class="btn wide" id="gg">Continuar con Google</button><p class="small mut" style="text-align:center">o con correo</p><label>Correo</label><input id="em" type="email" autocomplete="email"><label>Contraseña</label><input id="pw" type="password" autocomplete="current-password"><div class="row" style="margin-top:10px"><button class="btn" id="li">Entrar</button><button class="btn sec" id="su2">Crear cuenta</button></div><button class="btn ghost sm" id="rp">Olvidé mi contraseña</button>` : ""}</div>
  </div>
  <div class="card"><h3>Respaldo</h3><p class="small mut">Tus fotos y datos viven solo en este dispositivo. Haz un respaldo de vez en cuando.${lastBackup ? ` Último respaldo: ${esc(lastBackup)}.` : " Aún no has hecho uno."}</p><div class="row"><button class="btn sec" id="ex">⬇ Exportar todo</button><button class="btn sec" id="im">⬆ Importar</button></div><p class="small mut" id="stor"></p></div>
  <div class="card"><h3>Privacidad y datos</h3><p class="small mut">Las API keys nunca se incluyen en el respaldo ni se sincronizan. Puedes borrar todo lo guardado en este dispositivo (prendas, outfits, fotos y ajustes).</p><button class="btn bad sm" id="wipe">🗑 Borrar todos mis datos</button></div></details>
  <div class="card small mut"><h3 style="color:var(--tx)">Acerca de</h3>
    Versión ${esc(__APP_VERSION__)} · Se actualiza sola: cada vez que hay una versión nueva publicada, el APK y Chrome la cargan automáticamente.<br>
    <b>Automejora:</b> la app aprende de tus calificaciones ★, comentarios y lo que usas, y lo aplica en cada recomendación.<br>
    <b>Privacidad:</b> el escaneo de pose, silueta y rostro corre en tu dispositivo. Al proveedor de IA se envían las fotos solo cuando pides un análisis.<br>
    <b>Novedades v2:</b> rediseño completo, bienvenida guiada, tema claro/oscuro, ordenar y filtrar el armario, «Redescubre tu ropa», sync con fusión por campo, miniaturas y migraciones de datos.<br>
    <div class="row" style="margin-top:8px"><button class="btn sm sec" id="upd">Buscar actualización</button><a class="btn sm sec" target="_blank" rel="noopener" href="https://github.com/jisb2812/armario-ia/issues/new?title=${encodeURIComponent("Sugerencia: ")}&body=${encodeURIComponent("Versión: " + __APP_VERSION__ + "\n\n¿Qué te gustaría mejorar?\n")}">💬 Enviar sugerencia</a></div>
  </div>`;
  $$(".themes button").forEach((b) => (b.onclick = () => { saveSettings({ theme: b.dataset.th as any }); applyTheme(); $$(".themes button").forEach((x) => { x.classList.toggle("on", x === b); x.setAttribute("aria-pressed", String(x === b)); }); }));
  $("#inst") && ($("#inst").onclick = installApp);
  $("#tour").onclick = () => onboarding();
  const readAI = () => saveSettings({ provider: $<HTMLSelectElement>("#pv").value as any, geminiKey: $<HTMLInputElement>("#gk").value.trim(), geminiModel: $<HTMLSelectElement>("#gm").value, apiKey: $<HTMLInputElement>("#k").value.trim(), model: $<HTMLSelectElement>("#mo").value, city: $<HTMLInputElement>("#ci").value.trim(), photoMode: $<HTMLSelectElement>("#pm").value as any, detailPass: $<HTMLInputElement>("#dp").checked });
  $("#rk").onchange = () => { saveSettings({ rememberKeys: $<HTMLInputElement>("#rk").checked }); toast($<HTMLInputElement>("#rk").checked ? "Las claves se recordarán" : "Las claves se borrarán al cerrar la app"); };
  $("#pv").onchange = () => { const g = $<HTMLSelectElement>("#pv").value === "gemini"; $("#pgem").style.display = g ? "block" : "none"; $("#pcl").style.display = g ? "none" : "block"; };
  $("#sv").onclick = () => { readAI(); toast("Guardado"); };
  $("#tk").onclick = async () => { readAI(); await guard(null, "", async () => { await AI.testKey(); toast("✅ La API key funciona"); }); };
  $("#sv2").onclick = () => { saveSettings({ falKey: $<HTMLInputElement>("#fk").value.trim(), falEditModel: $<HTMLInputElement>("#fm").value.trim() }); toast("Guardado"); };
  $("#sv3").onclick = () => { saveSettings({ sbUrl: $<HTMLInputElement>("#su").value.trim(), sbKey: $<HTMLInputElement>("#sk").value.trim() }); resetClient(); startSync(); ajustes(); };
  const auth = async (create: boolean) => guard(null, "", async () => {
    const r = await signIn($<HTMLInputElement>("#em").value.trim(), $<HTMLInputElement>("#pw").value, create);
    toast(r === "confirm" ? "Revisa tu correo para confirmar la cuenta y luego entra" : "✅ Conectado y sincronizado", 4000);
    ajustes();
  });
  $("#gg") && ($("#gg").onclick = () => guard(null, "", signInGoogle));
  $("#rp") && ($("#rp").onclick = () => guard(null, "", async () => { await resetPassword($<HTMLInputElement>("#em").value.trim()); toast("Te enviamos un enlace al correo", 4000); }));
  $("#li") && ($("#li").onclick = () => auth(false));
  $("#su2") && ($("#su2").onclick = () => auth(true));
  $("#sn") && ($("#sn").onclick = () => guard(null, "", async () => toast("Sincronizado " + (await syncNow()))));
  $("#so") && ($("#so").onclick = async () => { await signOut(); ajustes(); });
  $("#wc") && ($("#wc").onclick = async () => {
    if (!confirm("¿Borrar de la nube todas tus prendas, outfits y fotos sincronizadas? Lo de este dispositivo se mantiene.")) return;
    await guard(null, "", async () => { await wipeCloud(); toast("Datos de la nube borrados"); });
  });
  $("#ex").onclick = async () => {
    const blob = new Blob([JSON.stringify(await exportAll())], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = `armario-ia-${new Date().toISOString().slice(0, 10)}.json`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    localStorage.setItem("armario-backup", String(Date.now())); toast("Respaldo descargado");
  };
  $("#wipe").onclick = async () => {
    if (!confirm("Se borrarán TODAS tus prendas, outfits, fotos y ajustes de este dispositivo. ¿Continuar?")) return;
    if (!confirm("Última confirmación: esta acción no se puede deshacer. ¿Borrar todo?")) return;
    await wipeAll(); localStorage.clear(); toast("Datos borrados"); location.hash = "#/inicio"; setTimeout(() => location.reload(), 600);
  };
  navigator.storage?.estimate?.().then((e) => { const el = $("#stor"); if (el && e.usage != null) el.textContent = `Espacio usado: ${formatBytes(e.usage)}${e.quota ? ` de ${formatBytes(e.quota)}` : ""}`; });
  $("#im").onclick = () => {
    const i = document.createElement("input"); i.type = "file"; i.accept = "application/json";
    i.onchange = async () => { const f = i.files?.[0]; if (f) await guard(null, "", async () => toast(`${await importAll(JSON.parse(await f.text()))} registros importados`)); };
    i.click();
  };
  $("#upd").onclick = async () => { const r = await navigator.serviceWorker?.getRegistration(); await r?.update(); toast("Buscando… si hay versión nueva se recargará sola"); };
}

// ======================= SYNC STATE & SW =======================
function startSync() {
  const el = $("#syncState");
  onSyncState((st, msg) => {
    el.textContent = { off: "", out: "☁ sin sesión", ok: "☁ sincronizado", sync: "☁ …", err: "☁ error" }[st];
    el.title = msg || "";
    el.style.display = st === "off" ? "none" : "";
  });
  startAutoSync();
}
startSync();
onChange(() => {});
requestPersistence();
function applyTheme() {
  const t = settings().theme;
  if (t === "auto") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.dataset.theme = t;
  const light = t === "light" || (t === "auto" && matchMedia("(prefers-color-scheme: light)").matches);
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", light ? "#f6f4ef" : "#0e0f13");
}
applyTheme();
matchMedia("(prefers-color-scheme: light)").addEventListener?.("change", applyTheme);
$("#tabs").innerHTML = ([["inicio", "home", "Inicio", ""], ["armario", "shirt", "Armario", "inventario"], ["outfits", "sparkle", "Outfits", ""], ["cuerpo", "user", "Yo", "pelo"]] as const).map(([t, ic, l, alt]) => `<a href="#/${t}" data-t="${t}" ${alt ? `data-alt="${alt}"` : ""}>${icon(ic, 22)}${l}</a>`).join("");
$("#gear").innerHTML = icon("gear", 20);
const setOffline = () => ($("#offline").hidden = navigator.onLine);
window.addEventListener("online", setOffline);
window.addEventListener("offline", setOffline);
setOffline();

function onboarding() {
  const slides = [
    ["sparkle", "Tu estilista personal", "Escanea tu ropa y tu cuerpo; la IA arma outfits, estilos y cortes de pelo pensados para ti."],
    ["shield", "Tus datos son tuyos", "Fotos y prendas viven en este dispositivo. El escaneo corre aquí; a la IA solo se envía lo que pides analizar. Tus keys nunca salen de tu equipo."],
    ["gear", "Conéctala en 1 minuto", "Necesitas una API key gratuita de Google (sin tarjeta). Te guío paso a paso en Ajustes."],
  ];
  let i = 0;
  const m = modal(`<div class="onb" id="ob"></div>`);
  const draw = () => {
    const [ic, t, d] = slides[i];
    $("#ob", m).innerHTML = `<div class="big">${icon(ic, 34)}</div><h1 style="margin:6px 0">${t}</h1><p class="mut">${d}</p>
    <div class="dots">${slides.map((_, k) => `<i class="${k === i ? "on" : ""}"></i>`).join("")}</div>
    <div class="row" style="justify-content:center"><button class="btn ghost" id="obs">Omitir</button><button class="btn" id="obn">${i === slides.length - 1 ? "Empezar" : "Siguiente"}</button></div>`;
    $("#obs", m).onclick = () => m.remove();
    $("#obn", m).onclick = () => {
      if (i === slides.length - 1) { m.remove(); if (!AI.hasKey()) location.hash = "#/ajustes"; }
      else { i++; draw(); }
    };
  };
  draw();
  localStorage.setItem("armario-onb", "1");
}
if (!localStorage.getItem("armario-onb")) setTimeout(onboarding, 400);
runMigrations().then((n) => { if (n) render(); }).catch(console.warn);

navigator.storage?.persist?.().catch(() => {}); // evita que el navegador borre los datos locales bajo presión de espacio
if ("serviceWorker" in navigator && location.protocol === "https:") {
  navigator.serviceWorker.register("./sw.js").then((reg) => {
    setInterval(() => reg.update().catch(() => {}), 30 * 60_000);
    reg.addEventListener("updatefound", () => {
      const nw = reg.installing;
      nw?.addEventListener("statechange", () => { if (nw.state === "installed" && navigator.serviceWorker.controller) { toast("✦ Nueva versión instalada"); } });
    });
  });
  let reloaded = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => { if (!reloaded && !document.querySelector(".modal")) { reloaded = true; location.reload(); } });
}
render();

import { itemModal } from "./armario";
import { outfitCard, saveOutfit } from "./outfits";
import { weather } from "../weather";
import { all, getRec, settings, type Item, type Outfit, type Body, type Face } from "../db";
import * as AI from "../ai";
import { icon } from "../icons";
import { esc, cacheGet, greeting, stale, backupDue } from "../util";
import { $, app, toast, guard, swatches, S, standalone, installApp } from "../ui";

// ======================= INICIO =======================

export async function inicio() {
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
  <div class="card hero">
    <h1>${greeting(now.getHours())}</h1>
    <p class="sub">${esc(now.toLocaleDateString("es", { weekday: "long", day: "numeric", month: "long" }))}</p>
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
    ${S.installEvt && !standalone() ? `<a class="qa" id="qaInst" href="#/inicio" style="grid-column:1/-1">${icon("download", 22)}Instalar en este dispositivo</a>` : ""}
  </div>
  <div class="kpis" style="margin-top:12px"><div class="kpi"><b>${items.length}</b><span>prendas</span></div><div class="kpi"><b>${saved.length}</b><span>outfits guardados</span></div><div class="kpi"><b>${items.reduce((n, i) => n + i.wornCount, 0)}</b><span>usos</span></div></div>
  ${old.length ? `<h2>Redescubre tu ropa</h2><p class="small mut" style="margin-top:-4px">Llevan más de 30 días sin usarse.</p><div class="grid" id="old" style="grid-template-columns:repeat(4,1fr);gap:8px"></div>` : ""}
  ${body?.analysis ? `<div class="card"><h3>Tu paleta</h3>${swatches(body.analysis.palette)}</div>` : ""}
  ${saved.length ? `<h2>Guardados recientes</h2><div id="recent"></div>` : ""}`;
  $("#qaAdd").onclick = () => { S.pendingAdd = true; };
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



import { itemModal } from "./armario";
import { all, put, getRec, remove, type Item, type Inventory, type InvSnap } from "../db";
import * as AI from "../ai";
import { esc, idleItems } from "../util";
import { $, $$, app, buzz, toast, guard, list } from "../ui";
import { T } from "../text";

// ======================= INVENTARIO =======================
// Cantidades mínimas razonables (heurística local, gratis). Solo cuenta ropa en buen estado.
const TARGETS: { cat: string; min: number; label: string; forGoingOut?: boolean; match?: (i: Item) => boolean }[] = [
  { cat: "top", min: 6, label: "Partes de arriba", forGoingOut: true }, { cat: "bottom", min: 4, label: "Partes de abajo", forGoingOut: true },
  { cat: "outerwear", min: 2, label: "Abrigos / chaquetas", forGoingOut: true }, { cat: "shoes", min: 2, label: "Calzado", forGoingOut: true },
  { cat: "underwear", min: 7, label: "Ropa interior" }, { cat: "sleepwear", min: 2, label: "Pijama · polera", match: (i) => ["polera", "conjunto"].includes(AI.sleepKind(i)) }, { cat: "sleepwear", min: 2, label: "Pijama · pantalón", match: (i) => ["pantalon", "conjunto"].includes(AI.sleepKind(i)) },
];
const usable = (i: Item) => i.condition !== "deteriorada" && i.condition !== "manchada";
export function localAdvice(items: Item[]) {
  const replace = items.filter((i) => i.condition === "desgastada" || ((i.category === "underwear" || i.category === "sleepwear") && i.wornCount >= 40));
  const discard = items.filter((i) => i.condition === "deteriorada");
  const stained = items.filter((i) => i.condition === "manchada");
  const missing = TARGETS.map((t) => ({ t, have: items.filter((i) => i.category === t.cat && usable(i) && (!t.forGoingOut || i.usage !== "casa") && (!t.match || t.match(i))).length })).filter((x) => x.have < x.t.min).map((x) => `${x.t.label}: tienes ${x.have}, conviene al menos ${x.t.min}`);
  return { replace, discard, stained, missing };
}
export async function inventario() {
  const items = await all<Item>("items");
  const inv = (await getRec<Inventory>("profile", "inventory")) || ({ id: "inventory", updatedAt: 0, snaps: [] } as Inventory);
  const a = localAdvice(items);
  const casa = items.filter((i) => i.usage === "casa").length;
  const byCat = Object.fromEntries(AI.CATS.map((c) => [c, items.filter((i) => i.category === c).length]));
  const unrated = items.filter((i) => !i.condition);
  const idle = idleItems(items);
  const row = (i: Item, why: string, acts: string) => `<div class="row" style="flex-wrap:nowrap;align-items:center;margin:6px 0"><img src="${i.thumb || i.img}" style="width:52px;height:52px;object-fit:contain;background:#fff;border-radius:10px;flex:none"><div style="flex:1;min-width:0"><b class="small">${esc(i.name)}</b><div class="small mut">${esc(why)}</div></div>${acts}</div>`;
  app.innerHTML = `
  <div class="row sb"><h1>Inventario</h1><a class="pill acc" href="#/armario">← Armario</a></div>
  <p class="sub">Qué tienes, qué cambiar o botar y qué te falta.</p>
  <div class="card"><div class="row"><span class="pill acc">${items.length} prendas</span><span class="pill">${items.length - casa} para salir</span><span class="pill">${casa} para la casa</span><span class="pill ${a.replace.length + a.discard.length ? "warnp" : ""}">${a.replace.length + a.discard.length} por cambiar/botar</span></div>
  <div class="mt-2">${TARGETS.map((t) => { const have = items.filter((i) => i.category === t.cat && usable(i) && (!t.forGoingOut || i.usage !== "casa") && (!t.match || t.match(i))).length; return `<div class="row sb small" style="margin:3px 0"><span>${t.label}</span><b style="color:${have >= t.min ? "var(--acc2)" : "var(--bad, #c0392b)"}">${have}/${t.min}${have >= t.min ? " ✓" : " · falta"}</b></div>`; }).join("")}</div></div>
  ${unrated.length ? `<div class="card"><p class="small">${unrated.length} prenda(s) aún sin evaluar su estado.</p><button class="btn sec sm" id="assess">🔍 Evaluar estado con IA</button><div id="asOut"></div></div>` : ""}
  ${a.discard.length ? `<div class="card"><h3>Para botar o donar</h3>${a.discard.map((i) => row(i, i.conditionNote || "Deteriorada", `<button class="btn bad sm" data-del="${i.id}">Botar</button>`)).join("")}</div>` : ""}
  ${a.stained.length ? `<div class="card"><h3>Manchadas / sucias</h3>${a.stained.map((i) => row(i, (i.conditionNote || "Manchada") + (i.usage === "casa" ? " · ya es de casa" : ""), i.usage === "casa" ? "" : `<button class="btn sec sm" data-home="${i.id}">Para la casa</button>`)).join("")}</div>` : ""}
  ${a.replace.length ? `<div class="card"><h3>Conviene reemplazar</h3>${a.replace.map((i) => row(i, i.conditionNote || (i.condition === "desgastada" ? "Desgastada" : `Muy usada (${i.wornCount}x)`), `<button class="btn sec sm" data-open="${i.id}">Ver</button>`)).join("")}</div>` : ""}
  ${a.missing.length ? `<div class="card"><h3>Te falta</h3>${list(a.missing)}</div>` : ""}
  ${idle.length ? `<div class="card"><h3>Sin usar hace tiempo</h3><p class="small mut">Si no te la pones hace meses, puedes donarla o dejarla para la casa.</p>${idle.slice(0, 12).map(({ item: i, why }) => row(i, why, `<button class="btn sec sm" data-home="${i.id}">Para la casa</button>`)).join("")}${idle.length > 12 ? `<p class="small mut">Y ${idle.length - 12} más.</p>` : ""}</div>` : ""}
  <div class="card"><h3>Revisión con IA</h3><p class="small mut">Analiza todo el armario: qué reemplazar, qué botar y qué comprar primero.</p><button class="btn wide" id="rv">✦ Revisar inventario</button><div id="rvOut"></div></div>
  <div class="card"><div class="row sb"><h3 class="m0">Historial</h3><button class="btn sec sm" id="snap">Guardar foto de hoy</button></div>
  ${inv.snaps.length ? [...inv.snaps].reverse().map((s, k, arr) => { const prev = arr[k + 1]; const d = prev ? s.total - prev.total : 0; return `<details class="more"><summary>${new Date(s.t).toLocaleDateString("es", { day: "numeric", month: "short", year: "numeric" })} · ${s.total} prendas${prev ? ` (${d >= 0 ? "+" : ""}${d})` : ""}</summary><p class="small">Salir ${s.salir} · Casa ${s.casa} · Por cambiar/botar ${s.replace}</p><p class="small mut">${Object.entries(s.byCat).filter(([, n]) => n).map(([c, n]) => `${AI.CAT_ES[c]}: ${n}`).join(" · ")}</p>${s.missing.length ? `<p class="small">Faltaba:</p>${list(s.missing)}` : ""}${s.discard.length ? `<p class="small">Para botar:</p>${list(s.discard)}` : ""}</details>`; }).join("") : '<p class="small mut">Aún no hay registros. Guarda uno para ir viendo cómo evoluciona tu armario.</p>'}</div>`;

  const save = async (extra: { missing?: string[]; discard?: string[] } = {}) => {
    const snap: InvSnap = { t: Date.now(), total: items.length, salir: items.length - casa, casa, replace: a.replace.length + a.discard.length, byCat, missing: extra.missing || a.missing, discard: extra.discard || a.discard.map((i) => i.name) };
    inv.snaps = [...inv.snaps, snap].slice(-60);
    await put("profile", inv);
  };
  $("#snap").onclick = async () => { await save(); toast(T.registroGuardado); inventario(); };
  $$("[data-open]").forEach((el) => (el.onclick = () => { const it = items.find((x) => x.id === (el as HTMLElement).dataset.open); if (it) itemModal(it); }));
  $$("[data-home]").forEach((el) => (el.onclick = async () => { const it = items.find((x) => x.id === (el as HTMLElement).dataset.home)!; it.usage = "casa"; await put("items", it); toast(T.marcadaParaLaCasa); inventario(); }));
  $$("[data-del]").forEach((el) => (el.onclick = async () => {
    const it = items.find((x) => x.id === (el as HTMLElement).dataset.del)!; const snap = { ...it };
    await remove("items", it.id); buzz(20); inventario();
    toast(T.prendaEliminada, 6000, { label: "Deshacer", fn: async () => { await put("items", snap as Item); inventario(); } });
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
    $("#rvOut").innerHTML = `<p class="mt-2">${esc(r.summary)}</p>
    ${r.replace.length ? `<h3>Reemplazar</h3>${list(r.replace.map((x) => `${nm(x.itemId)}: ${x.reason}`))}` : ""}
    ${r.discard.length ? `<h3>Botar o donar</h3>${list(r.discard.map((x) => `${nm(x.itemId)}: ${x.reason}`))}` : ""}
    ${r.missing.length ? `<h3>Te falta</h3>${list(r.missing.map((x) => `[${x.priority}] ${x.item} — ${x.why}`))}` : ""}
    <p class="small mut">Guardado en el historial.</p>`;
  });
}


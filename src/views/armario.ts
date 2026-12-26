import { all, put, remove, uid, settings, type Item } from "../db";
import * as AI from "../ai";
import * as G from "../garment";
import { sanitizeBox } from "../garment";
import { makeThumb } from "../img";
import { icon } from "../icons";
import { esc, friendlyError } from "../util";
import { $, $$, app, buzz, toast, guard, pickFiles, modal, swatches, S, fileToImage, normalizeFile, crop } from "../ui";

// ======================= ARMARIO =======================
let catFilter = "all";
let sleepSub: "all" | AI.SleepKind = "all";
let sortBy = "recent";
export async function armario() {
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
  if (S.pendingAdd) { S.pendingAdd = false; add(false); }
}

let lastSkipped = 0;
export async function reviewDetected(src: string, imgW: number, imgH: number, found: Awaited<ReturnType<typeof AI.detectItems>>, auto = false): Promise<number> {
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

export function itemModal(i: Item) {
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
  $("#mk", m).onclick = () => { m.remove(); S.pendingMust = i; location.hash = "#/outfits"; };
}

// Genera miniaturas en segundo plano para prendas sin ellas (no cambia updatedAt: no dispara sync)
export async function backfillThumbs(items: Item[]) {
  let n = 0;
  for (const i of items) {
    if (i.thumb && i.thumbOf === i.img.length) continue;
    try { i.thumb = await makeThumb(i.img); i.thumbOf = i.img.length; await put("items", i, { silent: true, keepTime: true }); n++; } catch {}
  }
  return n;
}



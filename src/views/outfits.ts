import { weather } from "../weather";
import { all, put, getRec, remove, uid, type Item, type Outfit, type Body, type Pref } from "../db";
import * as AI from "../ai";
import { outfitCollage } from "../img";
import { icon } from "../icons";
import { esc, sameDay } from "../util";
import { sortByLayer } from "../stylist";
import { tryOnOutfit } from "../gen";
import { $, $$, app, buzz, toast, guard, swatches, list, render, S, viewPhoto } from "../ui";
import { T } from "../text";

// ======================= OUTFITS & ESTILOS =======================
let outTab: "crear" | "guardados" | "estilos" = "crear";
export async function saveOutfit(o: any, saved: boolean): Promise<Outfit> {
  return put<Outfit>("outfits", { id: uid(), updatedAt: 0, title: o.title, occasion: o.occasion, itemIds: o.itemIds, why: o.why, stylingTips: o.stylingTips, missing: o.missing, score: o.score, openIds: o.openIds, layering: o.layering, colorNote: o.colorNote, saved });
}
export function outfitCard(o: Outfit, map: Map<string, Item>) {
  const d = document.createElement("div");
  d.className = "card";
  const its = o.itemIds.map((id) => map.get(id)).filter(Boolean) as Item[];
  const sorted = sortByLayer(its); its.splice(0, its.length, ...sorted);
  const open = new Set(o.openIds || []);
  d.addEventListener("click", (e) => { const t = e.target as HTMLElement; const id = t.dataset?.ph; if (id) { const it = map.get(id); if (it) viewPhoto(it.img, it.name); } else if (t.classList?.contains("res")) viewPhoto((t as HTMLImageElement).src); });
  d.innerHTML = `<div class="row jsb"><h3 class="m0">${esc(o.title)}</h3><span class="pill acc">${o.score}/10</span></div>
  <p class="small mut">${esc(o.occasion)}</p>
  <div class="fit my-2">${its.map((i) => `<div><img class="zoomable" data-ph="${i.id}" src="${i.img}"><div class="lbl">${esc(i.name)}${open.has(i.id) ? " · abierta" : ""}</div></div>`).join("")}</div>
  ${o.layering ? `<p class="small"><b>Capas:</b> ${esc(o.layering)}</p>` : ""}${o.colorNote ? `<p class="small mut">Color: ${esc(o.colorNote)}</p>` : ""}
  ${o.tryOnImg ? `<img class="res my-2" src="${o.tryOnImg}">` : ""}
  <p>${esc(o.why)}</p>${o.stylingTips?.length ? `<details class="more"><summary>Tips de estilo</summary>${list(o.stylingTips)}</details>` : ""}
  ${o.missing?.length ? `<p class="small mut">Lo mejoraría: ${esc(o.missing.join(", "))}</p>` : ""}
  <div class="stars" title="Tu nota enseña a la IA">${[1, 2, 3, 4, 5].map((n) => `<button data-s="${n}" class="${(o.rating || 0) >= n ? "on" : ""}">★</button>`).join("")}</div>
  <input class="fb mt-1" placeholder="¿Qué te gustó o no? (la IA aprende de esto)" value="${esc(o.feedback || "")}">
  <div class="row mt-2">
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
      const now = Date.now();
      if (o.worn?.some((t) => sameDay(t, now))) return toast(T.yaLoMarcasteHoy);
      const prevO = { worn: o.worn, saved: o.saved };
      const prevI = its.map((i) => ({ i, wornCount: i.wornCount, lastWorn: i.lastWorn }));
      o.worn = [...(o.worn || []), now]; o.saved = true; await put("outfits", o);
      // una prenda ya marcada hoy (sola o en otro outfit) no suma otro uso
      for (const i of its) { if (i.lastWorn && sameDay(i.lastWorn, now)) continue; i.wornCount++; i.lastWorn = now; await put("items", i); }
      toast(T.registradoEnTuHistorial, 6000, { label: "Deshacer", fn: async () => {
        Object.assign(o, prevO); await put("outfits", o);
        for (const p of prevI) { p.i.wornCount = p.wornCount; p.i.lastWorn = p.lastWorn; await put("items", p.i); }
      } });
      maybeLearn();
    }
    if (a === "del") {
      const snap = { ...o };
      await remove("outfits", o.id); d.remove(); buzz(20);
      toast(T.outfitEliminado, 6000, { label: "Deshacer", fn: async () => { await put("outfits", snap as Outfit); render(); } });
    }
    if (a === "share") {
      await guard(null, "", async () => {
        const blob = await outfitCollage(o.title, o.occasion, its.map((i) => ({ src: i.thumb || i.img, label: i.name })));
        const file = new File([blob], "outfit.jpg", { type: "image/jpeg" });
        if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file], title: o.title, text: o.why }); } catch (e: any) { if (e?.name !== "AbortError") throw e; } }
        else { const a = document.createElement("a"); a.href = URL.createObjectURL(file); a.download = "outfit.jpg"; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10_000); toast(T.imagenDescargada); }
      });
    }
    if (a === "try") {
      const body = await getRec<Body>("profile", "body");
      if (!body?.front) return toast(T.primeroEscaneaTuCuerpo);
      await guard($(".tryOut", d), "Generando foto tuya con el outfit (fal.ai)…", async () => {
        o.tryOnImg = await tryOnOutfit(body.front!, its.map((i) => ({ img: i.img, name: i.name })));
        await put("outfits", o);
        $(".tryOut", d).innerHTML = `<img class="res mt-2" src="${o.tryOnImg}"><p class="small mut">Imagen generada por IA: referencial, puede alterar detalles.</p>`;
      });
    }
  });
  return d;
}
let learning = false;
export async function maybeLearn() {
  const outs = (await all<Outfit>("outfits")).filter((o) => o.rating || o.worn?.length);
  const pref = (await getRec<Pref>("profile", "pref")) || ({ id: "pref", updatedAt: 0, summary: "", likes: [], dislikes: [], style: "", budget: "", notes: "" } as Pref);
  const last = Number(localStorage.getItem("armario-learned") || 0);
  if (learning || outs.length < 3 || outs.length - last < 3 || !AI.hasKey()) return;
  learning = true;
  try {
    const r = await AI.learnTaste();
    if (r) { pref.aiProfile = r.profile; await put("profile", pref); localStorage.setItem("armario-learned", String(outs.length)); toast(T.laIaActualizoTu); }
  } catch (e) { console.warn(e); } finally { learning = false; }
}

let scope: AI.Scope = "salir";
export async function outfits() {
  const items = await all<Item>("items");
  const map = new Map(items.map((i) => [i.id, i]));
  app.innerHTML = `<h1>Outfits y estilos</h1>
  <div class="chips" role="tablist">${(["crear", "guardados", "estilos"] as const).map((t) => `<span class="chip ${outTab === t ? "on" : ""}" role="tab" tabindex="0" aria-selected="${outTab === t}" data-t="${t}">${{ crear: "Crear", guardados: "Guardados / historial", estilos: "Estilos para mí" }[t]}</span>`).join("")}</div>
  <div id="pane"></div>`;
  $$(".chip[data-t]").forEach((c) => { c.onclick = () => { outTab = c.dataset.t as any; outfits(); }; c.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); c.click(); } }; });
  const pane = $("#pane");
  if (outTab === "crear") {
    const must = S.pendingMust; S.pendingMust = null;
    const myOcc = ((await getRec<Pref>("profile", "pref"))?.occasions || []).map((x) => x.trim()).filter(Boolean);
    pane.innerHTML = `<div class="card">
      <label>¿Para qué es?</label>
      <div class="row" id="sc" role="radiogroup">${(Object.keys(AI.SCOPE_ES) as AI.Scope[]).map((k) => `<span class="chip ${k === scope ? "on" : ""}" role="radio" tabindex="0" aria-checked="${k === scope}" data-sc="${k}">${{ salir: "🚶 Salir", casa: "🏠 Casa", deporte: "🏃 Deporte", dormir: "🌙 Dormir" }[k]}</span>`).join("")}</div>
      <label>Ocasión</label><input id="oc" placeholder="ej: oficina, cita, matrimonio de día, carrete, viaje, entrevista">
      <div class="row">${[...new Set([...(myOcc || []), "Trabajo", "Casual finde", "Cita", "Evento formal", "Deporte", "Viaje"])].slice(0, 9).map((x) => `<span class="chip" data-oc="${x}">${x}</span>`).join("")}</div>
      ${must ? `<p class="small">Incluir: <b>${esc(must.name)}</b></p>` : ""}
      <details class="more"><summary>Más opciones</summary>
      <label>Capas hoy</label><select id="ly"><option value="">Según mi preferencia</option><option value="poco">Pocas capas</option><option value="normal">Normal</option><option value="capas">Más capas (camisa abierta, overshirt…)</option></select>
      <label>Clima</label><div class="row"><input id="wx" class="f1" placeholder="vacío = automático"><button class="btn sm sec" id="gw">🌤 Auto</button></div>
      <label>Estilo / ánimo (opcional)</label><input id="md" placeholder="ej: elegante pero cómodo, monocromo">
      <label>Cantidad</label><select id="ct"><option>3</option><option>5</option><option>1</option></select></details>
      <button class="btn wide mt-3" id="go">✦ Crear outfits</button></div><div id="out"></div>`;
    $$(".chip[data-sc]").forEach((c) => { const pick = () => { scope = c.dataset.sc as AI.Scope; $$(".chip[data-sc]").forEach((x) => { x.classList.toggle("on", x === c); x.setAttribute("aria-checked", String(x === c)); }); }; c.onclick = pick; c.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(); } }; });
    $$(".chip[data-oc]").forEach((c) => (c.onclick = () => { $<HTMLInputElement>("#oc").value = c.dataset.oc!; $("#go").click(); }));
    $("#gw").onclick = async () => { $<HTMLInputElement>("#wx").value = "Obteniendo…"; $<HTMLInputElement>("#wx").value = await weather().catch(() => "") || ""; if (!$<HTMLInputElement>("#wx").value) toast(T.noPudeObtenerEl); };
    $("#go").onclick = () => guard($("#out"), "La IA está combinando tu armario…", async () => {
      const wx = $<HTMLInputElement>("#wx").value || (await weather().catch(() => ""));
      const lyOv = $<HTMLSelectElement>("#ly").value;
      const r = await AI.suggestOutfits({ layering: lyOv as any, occasion: $<HTMLInputElement>("#oc").value, weather: wx, mood: $<HTMLInputElement>("#md").value, count: Number($<HTMLSelectElement>("#ct").value), scope, mustInclude: must ? [must] : [] });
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
    <button class="btn wide mt-2" id="st">✦ Proponer estilos</button></div><div id="sOut"></div>`;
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


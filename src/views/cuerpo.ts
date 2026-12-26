import { put, getRec, type Body, type Pref } from "../db";
import * as AI from "../ai";
import { esc } from "../util";
import { $, app, toast, guard, pickFiles, swatches, list, seg, fileToImage, scanBody, sampleColors } from "../ui";

// ======================= CUERPO =======================
export async function cuerpo() {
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
export function bodyAnalysisHtml(a: any) {
  return `<div class="card"><h3>${esc(a.bodyType)}</h3><p>${esc(a.summary)}</p><p class="mut">${esc(a.proportions)}</p>
  <h3>Colorimetría</h3><p class="kv">Subtono: <b>${esc(a.undertone)}</b> · Estación: <b>${esc(a.colorSeason)}</b></p>
  <p class="small mut">Te favorecen:</p>${swatches(a.palette)}<p class="small mut" style="margin-top:6px">Evitar cerca del rostro:</p>${swatches(a.avoidColors)}
  <h3>Reglas de calce</h3>${list(a.fitRules)}<h3>Prendas clave</h3>${list(a.keyPieces)}<h3>Evitar</h3>${list(a.avoid)}
  <h3>Tallas aproximadas</h3><p>${esc(a.sizeHints)}</p><p class="small mut">Confiabilidad: ${esc(a.confidence)}</p></div>`;
}


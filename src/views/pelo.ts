import { put, getRec, type Face } from "../db";
import * as AI from "../ai";
import { esc } from "../util";
import { previewHair } from "../gen";
import { $, $$, app, toast, guard, pickFiles, list, seg, fileToImage, scanFace } from "../ui";

// ======================= PELO =======================
export async function pelo() {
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


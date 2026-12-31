import { applyTheme, onboarding, startSync } from "../shell";
import { settings, saveSettings, exportAll, importAll, wipeAll } from "../db";
import * as AI from "../ai";
import { icon } from "../icons";
import { esc, formatBytes } from "../util";
import { SETUP_SQL, signInGoogle, resetPassword, supaConf, builtInConf, cambioDeProyecto, signIn, signOut, wipeCloud, limpiarFotos, syncNow, session, resetClient } from "../sync";
import { $, $$, app, toast, guard, S, standalone, installApp } from "../ui";
import { T } from "../text";

declare const __APP_VERSION__: string;

// ======================= AJUSTES =======================
export async function ajustes() {
  const s = settings();
  const ses = await session().catch(() => null);
  const lastBackup = localStorage.getItem("armario-backup") ? new Date(Number(localStorage.getItem("armario-backup"))).toLocaleDateString("es") : "";
  app.innerHTML = `<h1>Ajustes</h1><p class="sub">Todo se guarda solo en tu dispositivo.</p>
  <div class="card"><h3>Apariencia</h3><div class="themes" role="group" aria-label="Tema">${([["auto", "Automático", "sparkle"], ["light", "Claro", "sun"], ["dark", "Oscuro", "moon"]] as const).map(([v, l, ic]) => `<button data-th="${v}" class="${s.theme === v ? "on" : ""}" aria-pressed="${s.theme === v}">${icon(ic, 22)}${l}</button>`).join("")}</div>
    ${S.installEvt && !standalone() ? `<button class="btn sec wide mt-2" id="inst">${icon("download")} Instalar app en este dispositivo</button>` : ""}
    <button class="btn ghost sm mt-2" id="tour">Ver la bienvenida otra vez</button></div>
  <div class="card"><h3>Motor de IA</h3>
    <label class="check"><input type="checkbox" id="rk" ${s.rememberKeys ? "checked" : ""}> Recordar mis claves en este dispositivo</label><p class="small mut" style="margin:0 0 8px">Si lo desmarcas, las claves se borran al cerrar la app y tendrás que volver a ponerlas.</p>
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
    <label class="check"><input type="checkbox" id="dp" ${s.detailPass ? "checked" : ""}> Análisis detallado (segunda pasada por prenda: más preciso, 1 llamada extra por foto)</label>
    <label>Foto de prendas nuevas</label><select id="pm" aria-label="Foto de prendas nuevas"><option value="blanco" ${s.photoMode !== "original" ? "selected" : ""}>Fondo blanco (recomendado)</option><option value="original" ${s.photoMode === "original" ? "selected" : ""}>Foto original</option></select>
    <p class="small mut">Se guardan las dos versiones y puedes alternar en cada prenda.</p>
    <label>Ciudad (para el clima si no das ubicación)</label><input id="ci" value="${esc(s.city)}" placeholder="ej: Santiago">
    <p class="small mut">La key se guarda solo en este dispositivo y se envía únicamente al proveedor elegido. Límite gratis de Google: cupo diario por proyecto; si se agota, espera o vuelve mañana.</p>
    <div class="row mt-2"><button class="btn" id="sv">Guardar</button><button class="btn sec" id="tk">Probar key</button></div>
  </div>
  <details class="more"><summary>Avanzado: imágenes, sincronización, respaldo</summary><div class="card"><h3>Previsualización fotorrealista (opcional)</h3>
    <p class="small mut">La IA de texto analiza pero no genera imágenes, y los modelos de imagen de Google no tienen plan gratis. Para verte con un corte de pelo o un outfit puesto se usa un modelo de imagen de <a target="_blank" rel="noopener" href="https://fal.ai/dashboard/keys">fal.ai</a> (pago por uso, ~US$0,04–0,15 por imagen).</p>
    <label>API key de fal.ai</label><input id="fk" type="password" value="${esc(s.falKey)}" placeholder="opcional">
    <label>Modelo de edición</label><input id="fm" value="${esc(s.falEditModel)}">
    <button class="btn sec mt-2" id="sv2">Guardar</button>
  </div>
  <div class="card"><h3>Sincronización APK ↔ Chrome</h3>
    <p class="small mut">Tus datos viven en cada dispositivo. Para sincronizarlos entre el celular y Chrome usa tu propio proyecto gratuito de <a target="_blank" rel="noopener" href="https://supabase.com/dashboard">Supabase</a>: crea un proyecto, pega este SQL en <i>SQL Editor</i> y copia la <i>Project URL</i> y la <i>anon/publishable key</i> (Project Settings → API). Usa la misma cuenta (correo o Google) en ambos dispositivos. Para Google: Authentication → Providers → Google, y en Authentication → URL Configuration agrega <code>https://jisb2812.github.io/Armario-IA/</code> como Site URL y Redirect URL.</p>
    <details><summary class="small">Ver SQL</summary><textarea readonly style="min-height:180px;font-family:monospace;font-size:12px">${esc(SETUP_SQL)}</textarea></details>
    <label>Project URL</label><input id="su" value="${esc(s.sbUrl || supaConf().url)}" placeholder="https://xxxx.supabase.co">
    <label>Anon / publishable key</label><input id="sk" value="${esc(s.sbKey || supaConf().key)}">
    <button class="btn sec mt-2" id="sv3">Guardar conexión</button>${builtInConf().url && s.sbUrl && s.sbUrl !== builtInConf().url ? `<button class="btn sec mt-2" id="sv4">Usar la nube incluida en la app</button><p class="small mut" style="margin:4px 0 0">Este equipo usa otro proyecto guardado. Al cambiar, tus datos de este equipo se suben a la nube incluida cuando inicies sesión.</p>` : ""}
    <div id="acct" class="mt-3">${ses ? `<p>Conectado como <b>${esc(ses.user.email)}</b></p><div class="row"><button class="btn" id="sn">Sincronizar ahora</button><button class="btn sec" id="so">Cerrar sesión</button></div><button class="btn sec sm mt-2" id="lf">🧹 Limpiar fotos sin uso</button> <button class="btn bad sm mt-2" id="wc">🗑 Borrar mis datos de la nube</button><p class="small mut" style="margin:4px 0 0">Borra lo sincronizado en tu Supabase. Lo de este dispositivo no se toca; los cambios nuevos se seguirán subiendo mientras tengas la sesión abierta.</p>` : supaConf().url ? `<button class="btn wide" id="gg">Continuar con Google</button><p class="small mut tc">o con correo</p><label>Correo</label><input id="em" type="email" autocomplete="email"><label>Contraseña</label><input id="pw" type="password" autocomplete="current-password"><div class="row mt-2"><button class="btn" id="li">Entrar</button><button class="btn sec" id="su2">Crear cuenta</button></div><button class="btn ghost sm" id="rp">Olvidé mi contraseña</button>` : ""}</div>
  </div>
  <div class="card"><h3>Respaldo</h3><p class="small mut">Tus fotos y datos viven solo en este dispositivo. Haz un respaldo de vez en cuando.${lastBackup ? ` Último respaldo: ${esc(lastBackup)}.` : " Aún no has hecho uno."}</p><div class="row"><button class="btn sec" id="ex">⬇ Exportar todo</button><button class="btn sec" id="im">⬆ Importar</button></div><p class="small mut" id="stor"></p></div>
  <div class="card"><h3>Privacidad y datos</h3><p class="small mut">Las API keys nunca se incluyen en el respaldo ni se sincronizan. Puedes borrar todo lo guardado en este dispositivo (prendas, outfits, fotos y ajustes).</p><button class="btn bad sm" id="wipe">🗑 Borrar todos mis datos</button></div></details>
  <div class="card small mut"><h3 style="color:var(--tx)">Acerca de</h3>
    Versión ${esc(__APP_VERSION__)} · Se actualiza sola: cada vez que hay una versión nueva publicada, el APK y Chrome la cargan automáticamente.<br>
    <b>Automejora:</b> la app aprende de tus calificaciones ★, comentarios y lo que usas, y lo aplica en cada recomendación.<br>
    <b>Privacidad:</b> el escaneo de pose, silueta y rostro corre en tu dispositivo. Al proveedor de IA se envían las fotos solo cuando pides un análisis.<br>
    <b>Novedades v2:</b> rediseño completo, bienvenida guiada, tema claro/oscuro, ordenar y filtrar el armario, «Redescubre tu ropa», sync con fusión por campo, miniaturas y migraciones de datos.<br>
    <div class="row mt-2"><button class="btn sm sec" id="upd">Buscar actualización</button><a class="btn sm sec" target="_blank" rel="noopener" href="https://github.com/jisb2812/armario-ia/issues/new?title=${encodeURIComponent("Sugerencia: ")}&body=${encodeURIComponent("Versión: " + __APP_VERSION__ + "\n\n¿Qué te gustaría mejorar?\n")}">💬 Enviar sugerencia</a></div>
  </div>`;
  $$(".themes button").forEach((b) => (b.onclick = () => { saveSettings({ theme: b.dataset.th as any }); applyTheme(); $$(".themes button").forEach((x) => { x.classList.toggle("on", x === b); x.setAttribute("aria-pressed", String(x === b)); }); }));
  $("#inst") && ($("#inst").onclick = installApp);
  $("#tour").onclick = () => onboarding();
  const readAI = () => saveSettings({ provider: $<HTMLSelectElement>("#pv").value as any, geminiKey: $<HTMLInputElement>("#gk").value.trim(), geminiModel: $<HTMLSelectElement>("#gm").value, apiKey: $<HTMLInputElement>("#k").value.trim(), model: $<HTMLSelectElement>("#mo").value, city: $<HTMLInputElement>("#ci").value.trim(), photoMode: $<HTMLSelectElement>("#pm").value as any, detailPass: $<HTMLInputElement>("#dp").checked });
  $("#rk").onchange = () => { saveSettings({ rememberKeys: $<HTMLInputElement>("#rk").checked }); toast($<HTMLInputElement>("#rk").checked ? "Las claves se recordarán" : "Las claves se borrarán al cerrar la app"); };
  $("#pv").onchange = () => { const g = $<HTMLSelectElement>("#pv").value === "gemini"; $("#pgem").style.display = g ? "block" : "none"; $("#pcl").style.display = g ? "none" : "block"; };
  $("#sv").onclick = () => { readAI(); toast(T.guardado); };
  $("#tk").onclick = async () => { readAI(); await guard(null, "", async () => { await AI.testKey(); toast(T.laApiKeyFunciona); }); };
  $("#sv2").onclick = () => { saveSettings({ falKey: $<HTMLInputElement>("#fk").value.trim(), falEditModel: $<HTMLInputElement>("#fm").value.trim() }); toast(T.guardado); };
  $("#sv3").onclick = () => { const antes = supaConf().url; saveSettings({ sbUrl: $<HTMLInputElement>("#su").value.trim(), sbKey: $<HTMLInputElement>("#sk").value.trim() }); if (supaConf().url !== antes) cambioDeProyecto(); resetClient(); startSync(); ajustes(); };
  const auth = async (create: boolean) => guard(null, "", async () => {
    const r = await signIn($<HTMLInputElement>("#em").value.trim(), $<HTMLInputElement>("#pw").value, create);
    toast(r === "confirm" ? "Revisa tu correo para confirmar la cuenta y luego entra" : "✅ Conectado y sincronizado", 4000);
    ajustes();
  });
  $("#gg") && ($("#gg").onclick = () => guard(null, "", signInGoogle));
  $("#rp") && ($("#rp").onclick = () => guard(null, "", async () => { await resetPassword($<HTMLInputElement>("#em").value.trim()); toast(T.teEnviamosUnEnlace, 4000); }));
  $("#li") && ($("#li").onclick = () => auth(false));
  $("#su2") && ($("#su2").onclick = () => auth(true));
  $("#sn") && ($("#sn").onclick = () => guard(null, "", async () => toast("Sincronizado " + (await syncNow()))));
  $("#so") && ($("#so").onclick = async () => { await signOut(); ajustes(); });
  $("#sv4") && ($("#sv4").onclick = () => { saveSettings({ sbUrl: "", sbKey: "" }); cambioDeProyecto(); startSync(); ajustes(); });
  $("#lf") && ($("#lf").onclick = async () => {
    if (!confirm("¿Borrar de la nube las fotos que ya no usa ninguna prenda ni outfit? Las de tus prendas actuales se mantienen.")) return;
    await guard(null, "", async () => { const n = await limpiarFotos(); toast(n ? `Se borraron ${n} fotos sin uso` : "No había fotos sin uso"); });
  });
  $("#wc") && ($("#wc").onclick = async () => {
    if (!confirm("¿Borrar de la nube todas tus prendas, outfits y fotos sincronizadas? Lo de este dispositivo se mantiene.")) return;
    await guard(null, "", async () => { await wipeCloud(); toast(T.datosDeLaNube); });
  });
  $("#ex").onclick = async () => {
    const blob = new Blob([JSON.stringify(await exportAll())], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = `armario-ia-${new Date().toISOString().slice(0, 10)}.json`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    localStorage.setItem("armario-backup", String(Date.now())); toast(T.respaldoDescargado);
  };
  $("#wipe").onclick = async () => {
    if (!confirm("Se borrarán TODAS tus prendas, outfits, fotos y ajustes de este dispositivo. ¿Continuar?")) return;
    if (!confirm("Última confirmación: esta acción no se puede deshacer. ¿Borrar todo?")) return;
    await wipeAll(); localStorage.clear(); toast(T.datosBorrados); location.hash = "#/inicio"; setTimeout(() => location.reload(), 600);
  };
  navigator.storage?.estimate?.().then((e) => { const el = $("#stor"); if (el && e.usage != null) el.textContent = `Espacio usado: ${formatBytes(e.usage)}${e.quota ? ` de ${formatBytes(e.quota)}` : ""}`; });
  $("#im").onclick = () => {
    const i = document.createElement("input"); i.type = "file"; i.accept = "application/json";
    i.onchange = async () => { const f = i.files?.[0]; if (f) await guard(null, "", async () => toast(`${await importAll(JSON.parse(await f.text()))} registros importados`)); };
    i.click();
  };
  $("#upd").onclick = async () => { const r = await navigator.serviceWorker?.getRegistration(); await r?.update(); toast(T.buscandoSiHayVersion); };
}


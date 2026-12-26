import { $, $$, app, render, setRender } from "./ui";
import { inicio } from "./views/inicio";
import { cuerpo } from "./views/cuerpo";
import { armario } from "./views/armario";
import { inventario } from "./views/inventario";
import { outfits } from "./views/outfits";
import { pelo } from "./views/pelo";
import { ajustes } from "./views/ajustes";

const routes: Record<string, () => Promise<void>> = { inicio, cuerpo, armario, inventario, outfits, pelo, ajustes };
// Renders en serie y solo el último gana: cambiar rápido de pestaña nunca deja una pantalla vieja encima.
let rid = 0;
let running: Promise<void> = Promise.resolve();
function renderRoute(): Promise<void> {
  const my = ++rid;
  running = running.then(() => (my === rid ? renderNow() : undefined)).catch((e) => console.error(e));
  return running;
}
async function renderNow() {
  const r = (location.hash.replace(/^#\//, "").split("/")[0] || "inicio") as keyof typeof routes;
  $$("#tabs a").forEach((a) => { const on = a.dataset.t === r || a.dataset.alt === r; a.classList.toggle("on", on); on ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"); });
  window.scrollTo(0, 0);
  $("#gear").classList.toggle("on", r === "ajustes");
  await (routes[r] || routes.inicio)();
  app.classList.remove("enter"); void app.offsetWidth; app.classList.add("enter");
}
setRender(renderRoute);
window.addEventListener("hashchange", render);
window.addEventListener("armario-synced", () => { if (!document.querySelector(".modal")) render(); });

import "./styles.css";
import { requestPersistence, runMigrations, onChange } from "./db";
import { icon } from "./icons";
import { $, toast, render } from "./ui";
import "./router";
import { startSync, applyTheme, onboarding } from "./shell";
import { T } from "./text";
// ======================= SYNC STATE & SW =======================
startSync();
onChange(() => {});
requestPersistence();
applyTheme();
matchMedia("(prefers-color-scheme: light)").addEventListener?.("change", applyTheme);
$("#tabs").innerHTML = ([["inicio", "home", "Inicio", ""], ["armario", "shirt", "Armario", "inventario"], ["outfits", "sparkle", "Outfits", ""], ["cuerpo", "user", "Yo", "pelo"]] as const).map(([t, ic, l, alt]) => `<a href="#/${t}" data-t="${t}" ${alt ? `data-alt="${alt}"` : ""}>${icon(ic, 22)}${l}</a>`).join("");
$("#gear").innerHTML = icon("gear", 20);
const setOffline = () => ($("#offline").hidden = navigator.onLine);
window.addEventListener("online", setOffline);
window.addEventListener("offline", setOffline);
setOffline();

if (!localStorage.getItem("armario-onb")) setTimeout(onboarding, 400);
runMigrations().then((n) => { if (n) render(); }).catch(console.warn);

navigator.storage?.persist?.().catch(() => {}); // evita que el navegador borre los datos locales bajo presión de espacio
if ("serviceWorker" in navigator && location.protocol === "https:") {
  navigator.serviceWorker.register("./sw.js").then((reg) => {
    setInterval(() => reg.update().catch(() => {}), 30 * 60_000);
    reg.addEventListener("updatefound", () => {
      const nw = reg.installing;
      nw?.addEventListener("statechange", () => { if (nw.state === "installed" && navigator.serviceWorker.controller) { toast(T.nuevaVersionInstalada); } });
    });
  });
  let reloaded = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => { if (!reloaded && !document.querySelector(".modal")) { reloaded = true; location.reload(); } });
}
render();


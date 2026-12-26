import { settings } from "./db";
import * as AI from "./ai";
import { icon } from "./icons";
import { startAutoSync, onSyncState } from "./sync";
import { $, modal } from "./ui";

export function startSync() {
  const el = $("#syncState");
  onSyncState((st, msg) => {
    el.textContent = { off: "", out: "☁ sin sesión", ok: "☁ sincronizado", sync: "☁ …", err: "☁ error" }[st];
    el.title = msg || "";
    el.style.display = st === "off" ? "none" : "";
  });
  startAutoSync();
}
export function applyTheme() {
  const t = settings().theme;
  if (t === "auto") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.dataset.theme = t;
  const light = t === "light" || (t === "auto" && matchMedia("(prefers-color-scheme: light)").matches);
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", light ? "#f6f4ef" : "#0e0f13");
}
export function onboarding() {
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

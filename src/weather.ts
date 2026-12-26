import { settings } from "./db";
import { weatherDesc, cacheGet, cacheSet } from "./util";

// ======================= WEATHER =======================
export async function weather(): Promise<string> {
  const hit = cacheGet(localStorage.getItem("armario-weather"), 30 * 60_000);
  if (hit) return hit;
  try {
    const w = await weatherLive();
    if (w) localStorage.setItem("armario-weather", cacheSet(w));
    return w;
  } catch (e) {
    return cacheGet(localStorage.getItem("armario-weather"), 6 * 3600_000) || ""; // sin red: último clima conocido
  }
}
export async function weatherLive(): Promise<string> {
  let lat: number, lon: number, place = "";
  try {
    const p = await new Promise<GeolocationPosition>((res, rej) => navigator.geolocation.getCurrentPosition(res, rej, { timeout: 8000, maximumAge: 3600_000 }));
    lat = p.coords.latitude; lon = p.coords.longitude;
  } catch {
    const city = settings().city;
    if (!city) return "";
    const g = await (await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=es`)).json();
    if (!g.results?.length) return "";
    lat = g.results[0].latitude; lon = g.results[0].longitude; place = g.results[0].name;
  }
  const d = await (await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=1`)).json();
  const c = d.current, dy = d.daily;
  const code = c.weather_code;
  const desc = weatherDesc(code);
  return `${place ? place + ": " : ""}${Math.round(c.temperature_2m)}°C ahora (sensación ${Math.round(c.apparent_temperature)}°C), ${desc}, viento ${Math.round(c.wind_speed_10m)} km/h; hoy mín ${Math.round(dy.temperature_2m_min[0])}° / máx ${Math.round(dy.temperature_2m_max[0])}°, prob. lluvia ${dy.precipitation_probability_max[0]}%`;
}


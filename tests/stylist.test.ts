import { describe, it, expect } from "vitest";
import { layerRole, canWearOpen, colorHarmony, parseWeather, checkOutfit, buildCombos, repairOutfit, stylePrefs, layerSummary } from "../src/stylist";
import type { Item } from "../src/db";

let n = 0;
const it_ = (name: string, category: string, hex: string, o: Partial<Item> = {}): Item => ({ id: "i" + ++n, updatedAt: 0, img: "", name, category, subcategory: o.subcategory || name, colors: [{ name: "x", hex }], pattern: "liso", material: "algodón", fit: "regular", formality: 3, seasons: [], styles: [], notes: "", wornCount: 0, ...o } as Item);

const tee = it_("Polera blanca", "top", "#f5f5f5");
const vest = it_("Chaleco raro", "top", "#333333", { layer: "exterior" });
const linen = it_("Camisa de lino beige", "top", "#d8c8a5", { material: "lino", subcategory: "camisa" });
const jeans = it_("Jeans azules", "bottom", "#46648f");
const shoes = it_("Zapatillas blancas", "shoes", "#eeeeee");
const parka = it_("Parka negra", "outerwear", "#111111", { material: "plumas" });

describe("capas", () => {
  it("clasifica roles", () => {
    expect(layerRole(tee)).toBe("base"); expect(layerRole(linen)).toBe("mid"); expect(layerRole(parka)).toBe("outer"); expect(layerRole(jeans)).toBe("bottom");
  });
  it("el campo layer de la ficha manda", () => { expect(layerRole(vest)).toBe("outer"); });
  it("camisa de lino puede ir abierta; polera no", () => { expect(canWearOpen(linen)).toBe(true); expect(canWearOpen(tee)).toBe(false); });
  it("polera + camisa de lino abierta con clima templado", () => {
    const c = checkOutfit([tee, linen, jeans, shoes], stylePrefs(), parseWeather("20°C ahora (sensación 20°C), despejado"));
    expect(c.open).toEqual([linen.id]); expect(c.ok).toBe(true);
  });
  it("detecta abrigo doble y falta de abajo", () => {
    expect(checkOutfit([tee, parka, it_("Otra", "outerwear", "#222")]).issues.join()).toMatch(/dos abrigos/);
    expect(checkOutfit([tee, shoes]).issues.join()).toMatch(/parte de abajo/);
  });
  it("frío sin capa es problema", () => { expect(checkOutfit([tee, jeans, shoes], stylePrefs(), parseWeather("5°C ahora (sensación 3°C)")).ok).toBe(false); });
  it("repara duplicados y ordena", () => {
    const m = new Map([tee, jeans, it_("Short", "bottom", "#999"), shoes, parka].map((i) => [i.id, i]));
    const r = repairOutfit([...m.keys()], m, stylePrefs(), parseWeather("10°C ahora"));
    expect(r.dropped).toBe(1); expect(r.itemIds[0]).toBe(parka.id);
  });
  it("resumen de capas", () => { expect(layerSummary([linen, tee, jeans], [linen.id])).toMatch(/Polera blanca debajo.*abierta/); });
});

describe("color", () => {
  it("neutros siempre bien", () => { expect(colorHarmony(["#111111", "#f5f5f5", "#808080"]).score).toBeGreaterThanOrEqual(8); });
  it("muchos matices penaliza", () => { expect(colorHarmony(["#ff0000", "#00aa00", "#0000ff", "#ffcc00"]).score).toBeLessThan(4); });
  it("rojo con rosado choca", () => { expect(colorHarmony(["#cc1122", "#f4a0c0"]).score).toBeLessThan(6); });
});

describe("combos", () => {
  const all = [tee, linen, jeans, shoes, parka, it_("Pijama", "sleepwear", "#222"), it_("Calzoncillo", "underwear", "#222")];
  it("genera combos con capa abierta y sin pijamas", () => {
    const r = buildCombos(all, { weather: "19°C ahora (sensación 19°C), despejado" });
    expect(r.length).toBeGreaterThan(0);
    const ids = new Set(r.flatMap((c) => c.itemIds));
    expect([...ids].some((id) => all.find((x) => x.id === id)!.category === "sleepwear")).toBe(false);
    expect(r.some((c) => c.open.includes(linen.id))).toBe(true);
  });
  it("respeta colores evitados", () => {
    const r = buildCombos(all, { pref: { avoidColors: ["x"] } as any });
    expect(r.length).toBe(0);
  });
  it("respeta prenda obligatoria", () => { expect(buildCombos(all, { must: [linen] }).every((c) => c.itemIds.includes(linen.id))).toBe(true); });
});

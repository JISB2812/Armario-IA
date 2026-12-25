import { describe, it, expect, vi } from "vitest";
vi.mock("../src/vision", () => ({ loadImg: async () => ({}) }));
import { normHex, colorName, mergeColors, sanitizeBox } from "../src/garment";

describe("garment", () => {
  it("normHex acepta 3/6 dígitos y rechaza basura", () => {
    expect(normHex("#ABC")).toBe("#aabbcc");
    expect(normHex("336699")).toBe("#336699");
    expect(normHex("rojo")).toBeNull();
    expect(normHex(undefined)).toBeNull();
  });
  it("colorName nombra el color más cercano", () => {
    expect(colorName("#101010")).toBe("Negro");
    expect(colorName("#2a5bd0")).toBe("Azul");
  });
  it("mergeColors usa hex medido y conserva nombre de la IA si coincide", () => {
    const r = mergeColors([{ name: "Azul", hex: "#2858c8" }], [{ name: "Azul petróleo", hex: "#2a5bd0" }]);
    expect(r).toEqual([{ name: "Azul petróleo", hex: "#2858c8" }]);
    expect(mergeColors([], [{ name: "x", hex: "zzz" }])[0].hex).toBe("#808080");
  });
  it("sanitizeBox corrige cajas inválidas o fuera de rango", () => {
    expect(sanitizeBox(null, 100, 80)).toEqual({ x: 0, y: 0, w: 100, h: 80 });
    expect(sanitizeBox({ x: 95, y: 0, w: 50, h: 40 }, 100, 80)).toEqual({ x: 0, y: 0, w: 100, h: 80 });
    expect(sanitizeBox({ x: 10, y: 10, w: 200, h: 30 }, 100, 80)).toEqual({ x: 10, y: 10, w: 90, h: 30 });
  });
});

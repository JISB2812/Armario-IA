import { describe, it, expect } from "vitest";
import { capitalize, mergeColors, normHex, colorName } from "../src/garment";

describe("garment colors", () => {
  it("normaliza hex", () => { expect(normHex("#FFF")).toBe("#ffffff"); expect(normHex("rojo")).toBeNull(); });
  it("capitaliza nombres", () => { expect(capitalize("beige CLARO")).toBe("Beige claro"); });
  it("nombra tonos neutros", () => { expect(colorName("#ddcfb4")).toBeTruthy(); });
  it("no duplica nombres ni deja minúsculas", () => {
    const r = mergeColors([{ name: "Beige", hex: "#ddcfb4" }, { name: "Beige", hex: "#d9caae" }], [{ name: "beige claro", hex: "#e8dcc4" }]);
    expect(r.map((c) => c.name)).toEqual(["Beige claro"]);
  });
});

import { friendlyError } from "../src/util";
describe("errores de foto", () => {
  it("traduce el error de decodificación", () => {
    expect(friendlyError(new Error("The source image could not be decoded."), true)).toMatch(/No se pudo leer esta foto/);
  });
});

import { refineBand } from "../src/garment";
describe("refineBand", () => {
  it("quita una sombra negra pegada al borde de una prenda de un solo color", () => {
    const W = 100, H = 100, m = new Uint8Array(W * H).fill(1), px = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 4, dark = x >= 80; px[i] = dark ? 5 : 140; px[i + 1] = dark ? 5 : 140; px[i + 2] = dark ? 5 : 100; px[i + 3] = 255; }
    const out = refineBand(m, px, W, H);
    expect(out[50 * W + 90]).toBe(0);
    expect(out[50 * W + 40]).toBe(1);
  });
  it("no deja la máscara casi vacía", () => {
    const W = 60, H = 60, m = new Uint8Array(W * H).fill(1), px = new Uint8ClampedArray(W * H * 4);
    for (let p = 0; p < W * H; p++) { px[p * 4] = p % 2 ? 255 : 0; px[p * 4 + 3] = 255; }
    expect(refineBand(m, px, W, H).reduce((a, b) => a + b, 0)).toBeGreaterThan(W * H * 0.5);
  });
});

import { sleepKind } from "../src/ai";
describe("pijamas", () => {
  it("distingue polera, pantalón y conjunto", () => {
    expect(sleepKind({ category: "sleepwear", subcategory: "Polera" })).toBe("polera");
    expect(sleepKind({ category: "sleepwear", subcategory: "Pantalón" })).toBe("pantalon");
    expect(sleepKind({ category: "sleepwear", subcategory: "", name: "Short de pijama azul" })).toBe("pantalon");
    expect(sleepKind({ category: "sleepwear", subcategory: "Conjunto" })).toBe("conjunto");
    expect(sleepKind({ category: "sleepwear", subcategory: "", name: "Pijama" })).toBe("otro");
  });
});

import { findSimilar } from "../src/garment";
describe("findSimilar", () => {
  const base = { category: "top", subcategory: "Polera cuello redondo", name: "Polera azul marino", colors: [{ hex: "#1f2a55" }] };
  it("detecta una prenda repetida", () => {
    expect(findSimilar({ ...base, name: "Polera azul marino lisa" }, [base])).toBe(base);
  });
  it("no confunde colores ni categorías distintas", () => {
    expect(findSimilar({ ...base, colors: [{ hex: "#d9caae" }] }, [base])).toBeUndefined();
    expect(findSimilar({ ...base, category: "bottom" }, [base])).toBeUndefined();
  });
});

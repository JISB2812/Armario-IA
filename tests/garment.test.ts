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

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

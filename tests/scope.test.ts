import { describe, it, expect } from "vitest";
import { forScope } from "../src/ai";

const it0 = (o: any) => ({ id: "x", name: "a", subcategory: "", category: "top", usage: "salir", formality: 3, styles: [], ...o }) as any;
describe("forScope", () => {
  it("dormir solo pijamas", () => {
    expect(forScope(it0({ category: "sleepwear" }), "dormir")).toBe(true);
    expect(forScope(it0({}), "dormir")).toBe(false);
  });
  it("casa incluye uso casa o formalidad baja, no ropa interior", () => {
    expect(forScope(it0({ usage: "casa" }), "casa")).toBe(true);
    expect(forScope(it0({ formality: 1 }), "casa")).toBe(true);
    expect(forScope(it0({ formality: 4 }), "casa")).toBe(false);
    expect(forScope(it0({ category: "underwear", formality: 1 }), "casa")).toBe(false);
  });
  it("deporte por estilo o nombre", () => {
    expect(forScope(it0({ styles: ["deportivo"] }), "deporte")).toBe(true);
    expect(forScope(it0({ name: "Zapatillas running" }), "deporte")).toBe(true);
    expect(forScope(it0({}), "deporte")).toBe(false);
  });
});

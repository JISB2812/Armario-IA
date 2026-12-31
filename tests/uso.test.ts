import { describe, it, expect } from "vitest";
import { sameDay, createdFromId, idleItems } from "../src/util";

const D = 864e5;
const now = new Date(2026, 11, 31, 12).getTime();
const it_ = (o: any) => ({ id: "x", wornCount: 0, category: "top", ...o });

describe("sameDay", () => {
  it("mismo día", () => expect(sameDay(new Date(2026, 11, 31, 0, 5).getTime(), new Date(2026, 11, 31, 23, 50).getTime())).toBe(true));
  it("día distinto", () => expect(sameDay(new Date(2026, 11, 30, 23, 59).getTime(), new Date(2026, 11, 31, 0, 1).getTime())).toBe(false));
});

describe("createdFromId", () => {
  it("lee la fecha de un uid", () => expect(createdFromId(now.toString(36) + "abcdef")).toBe(now));
  it("ignora ids que no son uid", () => { expect(createdFromId("inventory")).toBeUndefined(); expect(createdFromId("")).toBeUndefined(); expect(createdFromId("zzzzzzzzzzzzzzzzzz")).toBeUndefined(); });
});

describe("idleItems", () => {
  const old = (now - 200 * D).toString(36) + "aaaaaa";
  const fresh = (now - 10 * D).toString(36) + "bbbbbb";
  it("prenda sin usar hace más de 6 meses", () => {
    const r = idleItems([it_({ lastWorn: now - 200 * D, wornCount: 3 })], now);
    expect(r).toHaveLength(1); expect(r[0].why).toMatch(/6 meses/);
  });
  it("prenda usada hace poco no aparece", () => expect(idleItems([it_({ lastWorn: now - 20 * D, wornCount: 3 })], now)).toHaveLength(0));
  it("nunca usada y agregada hace tiempo", () => expect(idleItems([it_({ id: old })], now)[0].why).toMatch(/Nunca usada/));
  it("nunca usada pero recién agregada no aparece", () => expect(idleItems([it_({ id: fresh })], now)).toHaveLength(0));
  it("deja fuera casa, dañadas y ropa interior", () => expect(idleItems([
    it_({ lastWorn: now - 400 * D, usage: "casa" }), it_({ lastWorn: now - 400 * D, condition: "deteriorada" }), it_({ lastWorn: now - 400 * D, category: "underwear" }),
  ], now)).toHaveLength(0));
  it("dice años y ordena de la más antigua", () => {
    const r = idleItems([it_({ id: "a", lastWorn: now - 200 * D }), it_({ id: "b", lastWorn: now - 800 * D })], now);
    expect(r.map((x) => x.item.id)).toEqual(["b", "a"]); expect(r[0].why).toMatch(/2 años/);
  });
});

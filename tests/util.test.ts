import { describe, it, expect } from "vitest";
import { esc, validateBackup, friendlyError, weatherDesc, cacheGet, cacheSet, formatBytes } from "../src/util";

const S = ["items", "outfits", "profile"];
describe("esc", () => {
  it("escapa HTML", () => expect(esc(`<img onerror="x">&'`)).toBe("&lt;img onerror=&quot;x&quot;&gt;&amp;&#39;"));
  it("tolera null", () => expect(esc(null)).toBe(""));
});
describe("validateBackup", () => {
  const ok = { app: "armario-ia", version: 1, data: { items: [{ id: "a", updatedAt: 1 }] } };
  it("acepta respaldo válido", () => expect(() => validateBackup(ok, S)).not.toThrow());
  it("rechaza otro archivo", () => expect(() => validateBackup({ app: "x" }, S)).toThrow(/no es un respaldo/));
  it("rechaza versión futura", () => expect(() => validateBackup({ ...ok, version: 9 }, S)).toThrow(/más nueva/));
  it("rechaza registros sin id", () => expect(() => validateBackup({ ...ok, data: { items: [{ updatedAt: 1 }] } }, S)).toThrow(/no válidos/));
  it("rechaza demasiados registros", () => expect(() => validateBackup(ok, S, 0)).toThrow(/demasiado grande/));
  it("rechaza null", () => expect(() => validateBackup(null, S)).toThrow());
});
describe("friendlyError", () => {
  it("offline", () => expect(friendlyError(new Error("x"), false)).toMatch(/Sin conexión/));
  it("fetch fallido", () => expect(friendlyError(new TypeError("Failed to fetch"))).toMatch(/Sin conexión/));
  it("401", () => expect(friendlyError({ status: 401, message: "x" })).toMatch(/API key/));
  it("429", () => expect(friendlyError({ status: 429, message: "x" })).toMatch(/Límite/));
  it("timeout", () => expect(friendlyError({ name: "TimeoutError" })).toMatch(/demasiado/));
  it("fallback", () => expect(friendlyError(undefined)).toMatch(/Algo salió mal/));
});
describe("weatherDesc", () => {
  it("códigos", () => { expect(weatherDesc(0)).toBe("despejado"); expect(weatherDesc(61)).toBe("lluvia"); expect(weatherDesc(95)).toBe("tormenta"); });
});
describe("cache", () => {
  it("vigente", () => expect(cacheGet(cacheSet("a", 1000), 500, 1400)).toBe("a"));
  it("vencido", () => expect(cacheGet(cacheSet("a", 1000), 500, 1600)).toBeNull());
  it("corrupto", () => expect(cacheGet("{x", 500)).toBeNull());
});
describe("formatBytes", () => it("formatea", () => { expect(formatBytes(512)).toBe("512 B"); expect(formatBytes(2048)).toBe("2 KB"); expect(formatBytes(5 * 1048576)).toBe("5.0 MB"); }));

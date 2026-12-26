import { describe, it, expect } from "vitest";
import { validateBackup, isSafeImg } from "../src/util";

const mk = (r: any) => ({ app: "armario-ia", version: 1, data: { items: [{ id: "a", updatedAt: 1, ...r }] } });
describe("respaldo: imágenes seguras", () => {
  it("acepta data:image y https", () => {
    expect(isSafeImg("data:image/jpeg;base64,/9j/4AAQ==")).toBe(true);
    expect(isSafeImg("https://v3.fal.media/x.png")).toBe(true);
    expect(isSafeImg(undefined)).toBe(true);
  });
  it("rechaza inyección en atributos y esquemas peligrosos", () => {
    expect(isSafeImg('x" onerror="alert(1)')).toBe(false);
    expect(isSafeImg("javascript:alert(1)")).toBe(false);
    expect(isSafeImg('https://a.com/x.png" onerror="1')).toBe(false);
    expect(isSafeImg("data:text/html;base64,AAAA")).toBe(false);
  });
  it("validateBackup falla con img maliciosa", () => {
    expect(() => validateBackup(mk({ img: 'a"><script>' }), ["items"])).toThrow(/imágenes/);
    expect(() => validateBackup(mk({ img: "data:image/png;base64,AAAA" }), ["items"])).not.toThrow();
  });
});

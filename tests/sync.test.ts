import { describe, it, expect } from "vitest";
import { mergeRecords, migrateRecord, stripLocal, SCHEMA_VERSION } from "../src/util";

const rec = (o: any) => ({ id: "a", updatedAt: 1, ...o });
describe("mergeRecords (sync)", () => {
  it("es simétrica en el campo más nuevo", () => {
    const a = rec({ updatedAt: 10, name: "A" }), b = rec({ updatedAt: 20, name: "B" });
    expect(mergeRecords(a, b, 0).name).toBe("B");
    expect(mergeRecords(b, a, 0).name).toBe("B");
  });
  it("une usos sin duplicar y toma el mayor contador", () => {
    const a = rec({ updatedAt: 10, worn: [1, 2], wornCount: 2 }), b = rec({ updatedAt: 20, worn: [2, 3], wornCount: 3 });
    const m = mergeRecords(a, b, 0);
    expect(m.worn).toEqual([1, 2, 3]);
    expect(m.wornCount).toBe(3);
  });
  it("conserva campos que solo tenía la versión vieja", () => {
    expect(mergeRecords(rec({ updatedAt: 10, notes: "x" }), rec({ updatedAt: 20 }), 0).notes).toBe("x");
  });
  it("borrado más nuevo gana; edición más nueva revive", () => {
    expect(mergeRecords(rec({ updatedAt: 10 }), rec({ updatedAt: 20, deleted: true }), 0).deleted).toBe(true);
    expect(mergeRecords(rec({ updatedAt: 10, deleted: true }), rec({ updatedAt: 20, name: "n" }), 0).deleted).toBeUndefined();
  });
  it("el resultado siempre es más nuevo que ambos (se vuelve a subir)", () => {
    expect(mergeRecords(rec({ updatedAt: 10 }), rec({ updatedAt: 20 }), 5).updatedAt).toBe(20);
    expect(mergeRecords(rec({ updatedAt: 10 }), rec({ updatedAt: 20 }), 99).updatedAt).toBe(99);
  });
});

describe("migración de datos", () => {
  it("es idempotente", () => {
    const once = migrateRecord("outfits", rec({ itemIds: null, score: "x" }), 1).rec;
    const twice = migrateRecord("outfits", once, 1);
    expect(twice.changed).toBe(false);
  });
  it("no toca registros ya en la versión actual ni borrados", () => {
    expect(migrateRecord("items", rec({ formality: 9 }), SCHEMA_VERSION).changed).toBe(false);
    expect(migrateRecord("items", rec({ deleted: true }), 1).changed).toBe(false);
  });
  it("arregla perfil con campos faltantes", () => {
    const r = migrateRecord("profile", { id: "pref", updatedAt: 1 }, 1).rec;
    expect(r.likes).toEqual([]);
    expect(r.dislikes).toEqual([]);
  });
});

describe("stripLocal", () => {
  it("quita miniaturas locales sin mutar el original", () => {
    const r = rec({ thumb: "t", thumbOf: 3, name: "x" });
    expect(stripLocal(r)).toEqual({ id: "a", updatedAt: 1, name: "x" });
    expect(r.thumb).toBe("t");
  });
});

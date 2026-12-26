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

import { migrateRecord, mergeRecords, stripLocal, greeting, stale, SCHEMA_VERSION } from "../src/util";
describe("migrateRecord", () => {
  it("normaliza prendas antiguas", () => {
    const m = migrateRecord("items", { id: "a", updatedAt: 1, name: "x", formality: 9 }, 1);
    expect(m.changed).toBe(true);
    expect(m.rec.colors).toEqual([]); expect(m.rec.formality).toBe(5); expect(m.rec.wornCount).toBe(0);
  });
  it("no toca lo ya migrado ni tombstones", () => {
    expect(migrateRecord("items", { id: "a", updatedAt: 1 }, SCHEMA_VERSION).changed).toBe(false);
    expect(migrateRecord("items", { id: "a", updatedAt: 1, deleted: true }, 1).changed).toBe(false);
  });
  it("outfits sin arrays", () => expect(migrateRecord("outfits", { id: "o", updatedAt: 1 }, 1).rec.itemIds).toEqual([]));
});
describe("mergeRecords", () => {
  const A = { id: "i", updatedAt: 10, name: "A", wornCount: 2, lastWorn: 5, worn: [1, 3] } as any;
  const B = { id: "i", updatedAt: 20, name: "B", wornCount: 1, lastWorn: 9, worn: [2, 3] } as any;
  it("gana el más nuevo y combina contadores", () => {
    const m = mergeRecords(A, B, 15);
    expect(m.name).toBe("B"); expect(m.wornCount).toBe(2); expect(m.lastWorn).toBe(9); expect(m.worn).toEqual([1, 2, 3]); expect(m.updatedAt).toBe(20);
  });
  it("es simétrico en el ganador", () => expect(mergeRecords(B, A, 15).name).toBe("B"));
  it("tombstone más nuevo gana", () => expect(mergeRecords(A, { id: "i", updatedAt: 30, deleted: true } as any).deleted).toBe(true));
  it("edición más nueva revive tombstone", () => expect(mergeRecords({ id: "i", updatedAt: 1, deleted: true } as any, B).deleted).toBeUndefined());
  it("sube updatedAt al reintegrar", () => expect(mergeRecords(A, B, 99).updatedAt).toBe(99));
});
describe("stripLocal / greeting / stale", () => {
  it("quita campos locales", () => expect(stripLocal({ id: "a", thumb: "x", thumbOf: 1, n: 2 } as any)).toEqual({ id: "a", n: 2 }));
  it("saludo", () => { expect(greeting(8)).toBe("Buenos días"); expect(greeting(15)).toBe("Buenas tardes"); expect(greeting(23)).toBe("Buenas noches"); });
  it("prendas sin uso", () => {
    const now = 100 * 864e5;
    const r = stale([{ updatedAt: 0, wornCount: 0 }, { updatedAt: 0, lastWorn: now - 864e5, wornCount: 1 }], 30, now);
    expect(r).toHaveLength(1);
  });
});

import { createLimiter, backupDue } from "../src/util";
describe("createLimiter", () => {
  it("nunca excede la concurrencia máxima y completa todo", async () => {
    const lim = createLimiter(2);
    let active = 0, peak = 0;
    const job = () => lim(async () => { active++; peak = Math.max(peak, active); await new Promise((r) => setTimeout(r, 5)); active--; return 1; });
    const r = await Promise.all(Array.from({ length: 7 }, job));
    expect(r.length).toBe(7);
    expect(peak).toBe(2);
  });
  it("libera el cupo si una tarea falla", async () => {
    const lim = createLimiter(1);
    await expect(lim(async () => { throw new Error("x"); })).rejects.toThrow("x");
    expect(await lim(async () => 5)).toBe(5);
  });
});
describe("backupDue", () => {
  const D = 86400_000, now = 100 * D;
  it("avisa solo con datos y respaldo viejo o inexistente", () => {
    expect(backupDue(0, 0, now)).toBe(false);
    expect(backupDue(3, 0, now)).toBe(true);
    expect(backupDue(3, now - 20 * D, now)).toBe(true);
    expect(backupDue(3, now - 2 * D, now)).toBe(false);
  });
});

import { hashStr, lruTrim } from "../src/util";
describe("caché de análisis", () => {
  it("hashStr es estable y distingue entradas", () => {
    expect(hashStr("abc")).toBe(hashStr("abc"));
    expect(hashStr("abc")).not.toBe(hashStr("abd"));
  });
  it("lruTrim mueve al final y descarta lo más antiguo", () => {
    expect(lruTrim(["a", "b"], "a", 3)).toEqual({ order: ["b", "a"], drop: [] });
    expect(lruTrim(["a", "b", "c"], "d", 3)).toEqual({ order: ["b", "c", "d"], drop: ["a"] });
  });
});

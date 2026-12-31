import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../src/db", () => ({ settings: () => ({}), all: async () => [], getRaw: async () => undefined, put: async () => {}, STORE_NAMES: ["items", "outfits", "profile"], onChange: () => {} }));
const mem = new Map<string, string>();
(globalThis as any).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => mem.set(k, String(v)), removeItem: (k: string) => mem.delete(k) };

const { paraSubir, alBajar, cambioDeProyecto } = await import("../src/sync");
const { refOf } = await import("../src/cloudimg");

const UID = "0b6a3f2e-1c4d-4e5f-8a9b-0c1d2e3f4a5b";
const toData = (seed: number) => `data:image/jpeg;base64,${btoa(String.fromCharCode(...Uint8Array.from({ length: 2400 }, (_, i) => (i * 7 + seed) & 255)))}`;
const FOTO = toData(5);

/** Cliente de Supabase falso: solo el bucket. */
function cliente(opts: { sinBucket?: boolean } = {}) {
  const archivos = new Map<string, Uint8Array>(); const subidas: string[] = [];
  return {
    archivos, subidas,
    storage: { from: (b: string) => ({
      upload: async (path: string, blob: Blob) => {
        if (opts.sinBucket) return { error: { message: "Bucket not found", statusCode: "404" } };
        expect(b).toBe("armario-fotos"); subidas.push(path);
        if (archivos.has(path)) return { error: { message: "The resource already exists" } };
        archivos.set(path, new Uint8Array(await blob.arrayBuffer())); return { error: null };
      },
      download: async (path: string) => { const a = archivos.get(path); return a ? { data: new Blob([a as BlobPart]), error: null } : { data: null, error: { message: "Object not found" } }; },
    }) },
  } as any;
}

beforeEach(() => { mem.clear(); cambioDeProyecto(); });

describe("fotos al sincronizar", () => {
  it("sube la foto una vez a la carpeta del usuario y deja la referencia en el registro", async () => {
    const c = cliente(), hechas = new Set<string>();
    const r1 = await paraSubir(c, UID, { id: "a", updatedAt: 1, img: FOTO } as any, hechas);
    const r2 = await paraSubir(c, UID, { id: "b", updatedAt: 1, img: FOTO } as any, hechas);
    expect((r1 as any).img).toBe(await refOf(FOTO));
    expect((r2 as any).img).toBe((r1 as any).img);
    expect(c.subidas.length).toBe(1);
    expect(c.subidas[0].startsWith(UID + "/")).toBe(true);
  });
  it("otro equipo baja el registro y recupera la misma foto", async () => {
    const c = cliente();
    const remoto = await paraSubir(c, UID, { id: "a", updatedAt: 1, img: FOTO } as any, new Set());
    const local = await alBajar(c, UID, remoto, undefined);
    expect((local as any).img).toBe(FOTO);
  });
  it("si el proyecto no tiene el bucket, la foto sigue dentro del registro", async () => {
    const r = await paraSubir(cliente({ sinBucket: true }), UID, { id: "a", updatedAt: 1, img: FOTO } as any, new Set());
    expect((r as any).img).toBe(FOTO);
  });
  it("una foto que falta en el bucket hace fallar la bajada (se reintenta luego)", async () => {
    const remoto = await paraSubir(cliente(), UID, { id: "a", updatedAt: 1, img: FOTO } as any, new Set());
    await expect(alBajar(cliente(), UID, remoto, undefined)).rejects.toBeTruthy();
  });
});

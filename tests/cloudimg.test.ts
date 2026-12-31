import { describe, it, expect } from "vitest";
import { offloadImgs, restoreImgs, refOf, pathOf, isImgRef, bytesOf } from "../src/cloudimg";

// Foto falsa de ~3 KB (base64 canónico)
const bytes = (seed: number, n = 2400) => Uint8Array.from({ length: n }, (_, i) => (i * 31 + seed) & 255);
const toData = (b: Uint8Array, mime = "image/jpeg") => `data:${mime};base64,${btoa(String.fromCharCode(...b))}`;
const A = toData(bytes(1)), B = toData(bytes(2), "image/png");
const UID = "0b6a3f2e-1c4d-4e5f-8a9b-0c1d2e3f4a5b";

describe("offloadImgs", () => {
  it("cambia cada foto grande por su referencia y la sube una sola vez", async () => {
    const up: string[] = [];
    const rec = { id: "x", updatedAt: 1, img: A, imgAlt: A, previews: [{ style: "s", img: B }], name: "polera" };
    const out = await offloadImgs(rec, async (ref) => { up.push(ref); });
    expect(up.length).toBe(2);
    expect(isImgRef(out.img)).toBe(true);
    expect(out.imgAlt).toBe(out.img);
    expect(out.previews[0].img).toMatch(/^sbimg:[0-9a-f]{64}\.png$/);
    expect(out.name).toBe("polera");
    expect(rec.img).toBe(A); // no muta el original
  });
  it("deja intactas las imágenes chicas y el texto", async () => {
    const tiny = toData(bytes(3, 10));
    const out = await offloadImgs({ id: "x", updatedAt: 1, img: tiny, notes: "data:image/no" }, async () => { throw new Error("no debe subir"); });
    expect(out.img).toBe(tiny);
  });
  it("si una subida falla, no devuelve el registro", async () => {
    await expect(offloadImgs({ id: "x", updatedAt: 1, img: A }, async () => { throw new Error("red"); })).rejects.toThrow("red");
  });
});

describe("restoreImgs", () => {
  it("usa la foto local con el mismo hash sin bajar nada", async () => {
    const remote = await offloadImgs({ id: "x", updatedAt: 2, img: A }, async () => {});
    const out = await restoreImgs(remote, { id: "x", updatedAt: 1, img: A }, async () => { throw new Error("no debe bajar"); });
    expect(out.img).toBe(A);
  });
  it("baja del bucket lo que falta y vuelve a armar el mismo dataURL", async () => {
    const remote = await offloadImgs({ id: "x", updatedAt: 2, img: A, previews: [{ img: B }] }, async () => {});
    const store: Record<string, Uint8Array> = { [await refOf(A)]: bytesOf(A), [await refOf(B)]: bytesOf(B) };
    const out = await restoreImgs(remote, undefined, async (ref) => store[ref]);
    expect(out.img).toBe(A);
    expect(out.previews[0].img).toBe(B);
  });
  it("rechaza una foto bajada que no coincide con su referencia", async () => {
    const remote = await offloadImgs({ id: "x", updatedAt: 2, img: A }, async () => {});
    await expect(restoreImgs(remote, undefined, async () => bytesOf(B))).rejects.toThrow(/no coincide/);
  });
  it("registros antiguos con fotos dentro pasan tal cual", async () => {
    const r = { id: "x", updatedAt: 2, img: A };
    expect(await restoreImgs(r, undefined, async () => { throw new Error("no"); })).toBe(r);
  });
});

describe("pathOf", () => {
  it("arma la ruta en la carpeta del usuario", async () => {
    const ref = await refOf(A);
    expect(pathOf(UID, ref)).toBe(`${UID}/${ref.slice(6)}`);
  });
  it("rechaza referencias o usuarios con otra forma", () => {
    expect(() => pathOf(UID, "sbimg:../../x.jpg")).toThrow();
    expect(() => pathOf("../otro", "sbimg:" + "a".repeat(64) + ".jpg")).toThrow();
  });
});

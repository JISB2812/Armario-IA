// Optional photorealistic previews via fal.ai (Claude analyzes but does not generate images).
import { createFalClient } from "@fal-ai/client";
import { settings } from "./db";

function fal() {
  const s = settings();
  if (!s.falKey) throw new Error("Para ver previsualizaciones fotorrealistas agrega una API key de fal.ai en Ajustes (opcional).");
  return createFalClient({ credentials: s.falKey, suppressLocalCredentialsWarning: true } as any);
}

async function toDataUrl(url: string) {
  const b = await (await fetch(url)).blob();
  return await new Promise<string>((res) => {
    const r = new FileReader();
    r.onload = () => res(r.result as string);
    r.readAsDataURL(b);
  });
}

async function editImage(prompt: string, images: string[]) {
  const s = settings();
  const models = [s.falEditModel, "fal-ai/nano-banana/edit"].filter((v, i, a) => v && a.indexOf(v) === i);
  let err: any;
  for (const m of models) {
    try {
      const r: any = await fal().subscribe(m, { input: { prompt, image_urls: images, num_images: 1, output_format: "jpeg" } });
      const url = r?.data?.images?.[0]?.url;
      if (url) return toDataUrl(url);
    } catch (e) {
      err = e;
    }
  }
  throw err || new Error("No se pudo generar la imagen");
}

export async function previewHair(photo: string, prompt: string) {
  return editImage(`${prompt}. Photorealistic, keep the exact same person, face, skin, expression, clothing, lighting and background. Only change the hairstyle.`, [photo]);
}

export async function tryOnOutfit(personPhoto: string, garments: { img: string; name: string }[]) {
  const list = garments.map((g, i) => `image ${i + 2}: ${g.name}`).join("; ");
  return editImage(`Virtual try-on. Image 1 is the person. Dress the person from image 1 in these garments: ${list}. Keep the person's identity, face, body shape, proportions, pose and background exactly the same. Photorealistic full-body photo, natural fit and fabric drape.`, [personPhoto, ...garments.map((g) => g.img)]);
}

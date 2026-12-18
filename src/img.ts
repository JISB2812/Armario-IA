// Utilidades de imagen (DOM). Miniaturas para grillas y collage para compartir outfits.
const load = (src: string) => new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error("No se pudo cargar la imagen")); i.src = src; });

export async function makeThumb(src: string, max = 320): Promise<string> {
  const im = await load(src);
  const k = Math.min(1, max / Math.max(im.width, im.height));
  const c = document.createElement("canvas");
  c.width = Math.round(im.width * k); c.height = Math.round(im.height * k);
  c.getContext("2d")!.drawImage(im, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.8);
}

export async function outfitCollage(title: string, subtitle: string, imgs: { src: string; label: string }[]): Promise<Blob> {
  const W = 1080, pad = 40, cols = imgs.length > 4 ? 3 : 2, cell = Math.floor((W - pad * (cols + 1)) / cols);
  const rows = Math.ceil(imgs.length / cols), H = 190 + rows * (cell + 56) + pad;
  const c = document.createElement("canvas"); c.width = W; c.height = H;
  const g = c.getContext("2d")!;
  g.fillStyle = "#f6f4ef"; g.fillRect(0, 0, W, H);
  g.fillStyle = "#1d1b17"; g.font = "700 48px system-ui,sans-serif"; g.fillText(title.slice(0, 40), pad, 90);
  g.fillStyle = "#6a665c"; g.font = "28px system-ui,sans-serif"; g.fillText(subtitle.slice(0, 60), pad, 135);
  const loaded = await Promise.all(imgs.map((x) => load(x.src).catch(() => null)));
  loaded.forEach((im, n) => {
    const x = pad + (n % cols) * (cell + pad), y = 170 + Math.floor(n / cols) * (cell + 56);
    g.fillStyle = "#fff"; g.fillRect(x, y, cell, cell);
    if (im) { const k = Math.min(cell / im.width, cell / im.height); g.drawImage(im, x + (cell - im.width * k) / 2, y + (cell - im.height * k) / 2, im.width * k, im.height * k); }
    g.fillStyle = "#1d1b17"; g.font = "26px system-ui,sans-serif"; g.fillText(imgs[n].label.slice(0, 28), x, y + cell + 36);
  });
  g.fillStyle = "#9a7421"; g.font = "600 24px system-ui,sans-serif"; g.textAlign = "right"; g.fillText("Armario IA", W - pad, H - 14);
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("No se pudo crear la imagen"))), "image/jpeg", 0.9));
}

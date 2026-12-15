import { test, expect } from "@playwright/test";

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFklEQVR4nGP8z8Dwn4EIwDiqkL4KAcT9GO0U4BxoAAAAAElFTkSuQmCC";
const backup = {
  app: "armario-ia", version: 1, exportedAt: 1,
  data: { items: [{ id: "t1", updatedAt: 1, img: PNG, name: "Camisa azul", category: "top", subcategory: "", colors: [{ name: "azul", hex: "#2255aa" }], pattern: "", material: "", fit: "", formality: 3, seasons: [], styles: [], notes: "", wornCount: 0 }] },
};

test("tabs y estados vacíos", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await page.goto("/");
  for (const [tab, h] of [["Armario", "Armario"], ["Outfits", "Outfits"], ["Yo", "Tu molde corporal"]] as const) {
    await page.getByRole("link", { name: tab }).click();
    await expect(page.locator("#app h1").first()).toContainText(h);
    await expect(page.locator("#tabs a[aria-current=page]")).toContainText(tab);
  }
  await page.goto("/#/armario");
  await expect(page.locator(".empty")).toContainText("Tu armario está vacío");
  expect(errors).toEqual([]);
});

test("importar respaldo, miniatura, deshacer y borrar datos", async ({ page }) => {
  await page.goto("/#/ajustes");
  await page.locator("details.more > summary").click();
  const chooser = page.waitForEvent("filechooser");
  await page.locator("#im").click();
  await (await chooser).setFiles({ name: "b.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(backup)) });
  await expect(page.locator("#toast")).toContainText("1 registros importados");

  await page.goto("/#/armario");
  await expect(page.locator(".item")).toHaveCount(1);
  await expect.poll(() => page.locator(".item img").getAttribute("src")).toContain("image/jpeg"); // miniatura generada

  await page.locator(".item").click();
  await page.locator("#del").click();
  await expect(page.locator(".item")).toHaveCount(0);
  await page.locator("#toast .tact").click();
  await expect(page.locator(".item")).toHaveCount(1);

  await page.goto("/#/ajustes");
  await page.locator("details.more > summary").click();
  page.on("dialog", (d) => d.accept());
  await page.locator("#wipe").click();
  await page.waitForLoadState("load");
  await page.goto("/#/armario");
  await expect(page.locator(".empty")).toBeVisible();
});

test("respaldo inválido muestra error claro", async ({ page }) => {
  await page.goto("/#/ajustes");
  await page.locator("details.more > summary").click();
  const chooser = page.waitForEvent("filechooser");
  await page.locator("#im").click();
  await (await chooser).setFiles({ name: "x.json", mimeType: "application/json", buffer: Buffer.from('{"app":"otro"}') });
  await expect(page.locator("#toast")).toContainText("no es un respaldo");
});

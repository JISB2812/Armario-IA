import { test, expect } from "@playwright/test";

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFklEQVR4nGP8z8Dwn4EIwDiqkL4KAcT9GO0U4BxoAAAAAElFTkSuQmCC";
const backup = {
  app: "armario-ia", version: 1, exportedAt: 1,
  data: { items: [{ id: "t1", updatedAt: 1, img: PNG, name: "Camisa azul", category: "top", subcategory: "", colors: [{ name: "azul", hex: "#2255aa" }], pattern: "", material: "", fit: "", formality: 3, seasons: [], styles: [], notes: "", wornCount: 0 }] },
};

test.beforeEach(async ({ page }, info) => {
  if (!info.title.includes("bienvenida")) await page.addInitScript(() => localStorage.setItem("armario-onb", "1"));
});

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

test("bienvenida guiada: 3 pasos y se recuerda", async ({ page }) => {
  await page.goto("/");
  const m = page.locator(".modal");
  await expect(m).toContainText("Tu estilista personal");
  await m.getByRole("button", { name: "Siguiente" }).click();
  await expect(m).toContainText("Tus datos son tuyos");
  await m.getByRole("button", { name: "Siguiente" }).click();
  await m.getByRole("button", { name: "Empezar" }).click();
  await expect(page).toHaveURL(/#\/ajustes/);
  await page.reload();
  await expect(page.locator(".modal")).toHaveCount(0);
});

test("inicio: saludo, pasos de configuración y accesos rápidos", async ({ page }) => {
  await page.goto("/#/inicio");
  await expect(page.locator("#app h1")).toContainText(/Buen/);
  await expect(page.locator(".step")).toHaveCount(4);
  await expect(page.locator(".qa")).toHaveCount(4);
  await expect(page.locator(".kpi")).toHaveCount(3);
});

test("tema claro/oscuro se aplica y persiste", async ({ page }) => {
  await page.goto("/#/ajustes");
  await page.locator('[data-th="light"]').click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.locator('[data-th="dark"]').click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});

const mk = (id: string, name: string, category: string, wornCount: number, favorite = false) => ({ id, updatedAt: 1, img: PNG, name, category, subcategory: "", colors: [], pattern: "", material: "", fit: "", formality: 3, seasons: [], styles: [], notes: "", wornCount, favorite });
test("armario: ordenar, filtrar por categoría/favoritas y buscar con /", async ({ page }) => {
  const data = { app: "armario-ia", version: 2, data: { items: [mk("a", "Zapatilla", "shoes", 1), mk("b", "Camisa", "top", 5, true), mk("c", "Jeans", "bottom", 3)] } };
  await page.goto("/#/ajustes");
  await page.locator("details.more > summary").click();
  const ch = page.waitForEvent("filechooser");
  await page.locator("#im").click();
  await (await ch).setFiles({ name: "b.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(data)) });
  await expect(page.locator("#toast")).toContainText("3 registros");
  await page.goto("/#/armario");
  await expect(page.locator(".item")).toHaveCount(3);
  await page.locator("#so").selectOption("worn");
  await expect(page.locator(".item .meta b").first()).toHaveText(/Camisa/);
  await page.locator("#so").selectOption("name");
  await expect(page.locator(".item .meta b").first()).toHaveText(/Camisa/);
  await page.locator('.chip[data-c="fav"]').click();
  await expect(page.locator(".item")).toHaveCount(1);
  await page.locator('.chip[data-c="all"]').click();
  await expect(page.locator('.chip[data-c="all"]')).toHaveClass(/on/);
  await expect(page.locator(".item")).toHaveCount(3);
  await page.keyboard.press("/");
  await expect(page.locator("#q")).toBeFocused();
  await page.locator("#q").fill("jeans");
  await expect(page.locator(".item")).toHaveCount(1);
  await page.locator("#q").fill("nada");
  await expect(page.locator("#grid")).toContainText("Sin resultados");
});

test("datos antiguos (esquema v1) se migran al abrir", async ({ page }) => {
  const old = { app: "armario-ia", version: 1, data: { items: [{ id: "o", updatedAt: 1, img: PNG, name: "Vieja", category: "top" }] } };
  await page.goto("/#/ajustes");
  await page.locator("details.more > summary").click();
  const ch = page.waitForEvent("filechooser");
  await page.locator("#im").click();
  await (await ch).setFiles({ name: "v1.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(old)) });
  await expect(page.locator("#toast")).toContainText("1 registros");
  await page.goto("/#/armario");
  await expect(page.locator(".item")).toHaveCount(1); // no falla aunque faltaban colores/estilos
});

test("sin conexión: aparece el aviso", async ({ page, context }) => {
  await page.goto("/");
  await expect(page.locator("#offline")).toBeHidden();
  await context.setOffline(true);
  await expect(page.locator("#offline")).toBeVisible();
  await context.setOffline(false);
  await expect(page.locator("#offline")).toBeHidden();
});

test("modal: se cierra con Esc y tiene role=dialog", async ({ page }) => {
  await page.goto("/");
  await page.goto("/#/ajustes");
  await page.locator("#tour").click();
  await expect(page.locator('.modal[role="dialog"]')).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".modal")).toHaveCount(0);
});

import AxeBuilder from "@axe-core/playwright";
test("accesibilidad: sin violaciones graves en pantallas principales", async ({ page }) => {
  for (const r of ["#/inicio", "#/armario", "#/outfits", "#/ajustes"]) {
    await page.goto("/" + r);
    await page.waitForTimeout(400);
    const res = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    const bad = res.violations.filter((v) => v.impact === "critical" || v.impact === "serious").map((v) => `${r}: ${v.id} (${v.nodes.length}) ${v.nodes[0]?.target}`);
    expect(bad).toEqual([]);
  }
});

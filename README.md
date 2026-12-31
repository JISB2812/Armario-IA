# Armario IA

Armario digital + estilista personal con IA (Claude). PWA instalable en Chrome y APK Android, con sincronización opcional entre ambos.

- **Escaneo corporal** en el dispositivo (MediaPipe pose + segmentación): molde, medidas aproximadas, proporciones; análisis de imagen personal con Claude.
- **Armario**: fotografía tu ropa; Claude detecta y cataloga cada prenda.
- **Outfits y estilos**: combinaciones por ocasión/clima/ánimo; aprende de tus ★ y de lo que usas.
- **Pelo**: forma de rostro + cortes recomendados + instrucciones para el barbero. Previsualización fotorrealista opcional (fal.ai).
- **Sync** APK ↔ Chrome con tu propio Supabase (SQL en Ajustes). Las fotos se guardan en el bucket privado `armario-fotos` (carpeta por usuario) y en la tabla queda solo una referencia; si el proyecto no tiene el bucket, viajan dentro del registro como antes. Para incluir un proyecto en la app, define las variables de Actions `SUPABASE_URL` y `SUPABASE_KEY`.

IA por defecto: Google Gemini (plan gratuito, key en aistudio.google.com/apikey); opcional Claude. Las keys las ingresa el usuario en Ajustes y se guardan solo en su dispositivo.

Desarrollo: `npm i && npm run dev`. Build: `npm run build`. CI (`.github/workflows/build.yml`) publica la web en GitHub Pages y el APK en Releases (`latest`).

## Calidad y seguridad
- `npm run e2e` (Playwright, flujos de UI; en local define `PW_CHROMIUM` si usas un Chromium propio).
- `npm test` (Vitest): utilidades puras en `src/util.ts` (validación de respaldos, errores, caché). CI (`ci.yml`) corre tests + build en cada PR.
- CSP restrictiva en `index.html`; las API keys solo viven en `localStorage` del dispositivo y nunca se exportan ni sincronizan.
- Dependabot semanal (npm y Actions). Ver `docs/plan-mejoras.pdf` para el plan de 20 mejoras y su estado.

## v2
Rediseño completo (sistema de diseño, tema claro/oscuro, bienvenida, inicio con progreso, armario con orden/filtros), sync con fusión por campo y esquema de datos versionado (`SCHEMA_VERSION` en `src/util.ts`).

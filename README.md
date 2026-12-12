# Armario IA

Armario digital + estilista personal con IA (Claude). PWA instalable en Chrome y APK Android, con sincronización opcional entre ambos.

- **Escaneo corporal** en el dispositivo (MediaPipe pose + segmentación): molde, medidas aproximadas, proporciones; análisis de imagen personal con Claude.
- **Armario**: fotografía tu ropa; Claude detecta y cataloga cada prenda.
- **Outfits y estilos**: combinaciones por ocasión/clima/ánimo; aprende de tus ★ y de lo que usas.
- **Pelo**: forma de rostro + cortes recomendados + instrucciones para el barbero. Previsualización fotorrealista opcional (fal.ai).
- **Sync** APK ↔ Chrome con tu propio Supabase (SQL en Ajustes).

La API key de Anthropic la ingresa el usuario en Ajustes (se guarda solo en su dispositivo).

Desarrollo: `npm i && npm run dev`. Build: `npm run build`. CI (`.github/workflows/build.yml`) publica la web en GitHub Pages y el APK en Releases (`latest`).

import { defineConfig } from "vite";
import { readFileSync } from "node:fs";
const pkg = JSON.parse(readFileSync("package.json", "utf8"));
export default defineConfig({
  base: "./",
  define: { __APP_VERSION__: JSON.stringify(pkg.version + "+" + Date.now().toString(36)) },
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 1000,
    rolldownOptions: { output: { manualChunks: (id: string) => (id.includes("@supabase") ? "supabase" : id.includes("@mediapipe") ? "mediapipe" : id.includes("@anthropic-ai") || id.includes("@fal-ai") ? "ai" : undefined) } },
  },
  test: { include: ["tests/**/*.test.ts"] },
});

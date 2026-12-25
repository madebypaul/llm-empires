import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/**
 * The preview: the whole game as one static page with no server, for hosts that serve plain files.
 * File names stay the same between builds, so a new version replaces the old one.
 */
export default defineConfig({
  base: "./",
  plugins: [react(), { name: "plain-script-tag", transformIndexHtml: (html) => html.replaceAll(" crossorigin", "") }],
  define: { "import.meta.env.VITE_PREVIEW": '"1"' },
  build: {
    outDir: "dist-demo",
    rollupOptions: { output: { entryFileNames: "app.js", chunkFileNames: "[name].js", assetFileNames: "[name][extname]" } },
  },
});

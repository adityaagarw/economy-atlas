import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// base "./" so the app works from any static host sub-path;
// tiles are fetched at ${import.meta.env.BASE_URL}tiles/...
export default defineConfig({
  plugins: [react()],
  base: "./",
  build: {
    outDir: "dist",
    sourcemap: false,
  },
});

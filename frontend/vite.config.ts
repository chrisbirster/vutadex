import { defineConfig } from "vite";
import solid from "@solidjs/vite-plugin";
import tailwind from "@tailwindcss/vite";
export default defineConfig({
  plugins: [solid(), tailwind()],
  build: { target: "es2022" },
});

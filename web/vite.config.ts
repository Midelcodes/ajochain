import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Only AJO_PUBLIC_* variables could ever reach the bundle, and none are used: every address comes from the
  // committed src/config.ts. The repo-root .env (private keys) sits outside this project and is never loaded.
  envPrefix: "AJO_PUBLIC_",
});

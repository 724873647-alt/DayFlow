import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig(({ mode }) => {
  const port = process.env.PORT || loadEnv(mode, process.cwd(), "PORT").PORT || "3001";
  if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
    throw new Error("PORT must be a valid backend port");
  }
  return {
    plugins: [react()],
    server: { port: 5173, proxy: { "/api": "http://127.0.0.1:" + port } },
  };
});

import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig({
  plugins: [
    react(),
    {
      name: "deny-private-data-paths",
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          let pathname: string;
          try {
            pathname = decodeURIComponent(
              new URL(req.url ?? "/", "http://localhost").pathname,
            );
          } catch {
            res.statusCode = 400;
            res.end();
            return;
          }
          if (
            /(?:^|\/)data(?:\/|$)|\.(?:db|sqlite)(?:[.-]|$)/i.test(pathname)
          ) {
            res.statusCode = 403;
            res.end("Forbidden");
            return;
          }
          next();
        });
      },
    },
  ],
  build: {
    outDir: "dist/client",
    chunkSizeWarningLimit: 700,
    rollupOptions: {
      output: {
        manualChunks: (id: string) =>
          id.includes("node_modules/three") ? "three" : undefined,
      },
    },
  },
  server: {
    fs: {
      deny: [
        "**/.env",
        "**/.env.*",
        "**/*.{crt,pem}",
        "**/.git/**",
        "**/data/**",
        "**/*.db*",
        "**/*.sqlite*",
      ],
    },
    port: 5173,
    strictPort: true,
    proxy: {
      "/ws": {
        target: `ws://127.0.0.1:${process.env.GAME_SERVER_PORT ?? 8787}`,
        ws: true,
        changeOrigin: false,
      },
      "/api": {
        target: `http://127.0.0.1:${process.env.GAME_SERVER_PORT ?? 8787}`,
        changeOrigin: false,
      },
    },
  },
});

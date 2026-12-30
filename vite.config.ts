import { bridge } from "./src/server/server.ts";

const local = {
  host: "127.0.0.1",
  cors: false,
  headers: {
    "X-Frame-Options": "DENY",
    "Content-Security-Policy": "frame-ancestors 'none'; object-src 'none'; base-uri 'self'",
  },
};

export default {
  build: { target: "es2022" },
  server: { ...local, forwardConsole: false },
  preview: local,
  plugins: [
    {
      name: "forma-local-codex",
      configureServer: bridge,
      configurePreviewServer: bridge,
    },
  ],
};

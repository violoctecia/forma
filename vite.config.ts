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
  // Safari needs its own names for some styles. The build adds them by itself, the
  // server for development only with this.
  css: {
    transformer: "lightningcss" as const,
    lightningcss: { targets: { safari: 18 << 16, chrome: 120 << 16 } },
  },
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

import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';
import { defineConfig, loadEnv } from 'vite';

const root = fileURLToPath(new URL('.', import.meta.url));
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, root, ['VITE_API_PROXY_TARGET', 'API_URL']);
  // Keep the existing .env.web backend selection server-side, not in fetch().
  // VITE_API_PROXY_TARGET overrides it for isolated local development/tests.
  const configured = process.env.VITE_API_PROXY_TARGET || env.VITE_API_PROXY_TARGET || env.API_URL;
  const target = configured && /^https?:\/\//i.test(configured)
    ? new URL(configured).origin
    : 'http://127.0.0.1:3000';
  return {
    envPrefix: ['VITE_', 'MCP_URL'],
    plugins: [react(), tailwind()],
    resolve: { alias: { '@': root } },
    server: {
      proxy: {
        '/api': { target, changeOrigin: true },
        '/mcp': { target, changeOrigin: true },
      },
    },
  };
});
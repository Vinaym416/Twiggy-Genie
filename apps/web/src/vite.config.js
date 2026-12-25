import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';
import {defineConfig} from 'vite';
export default defineConfig({
  envPrefix:['VITE_','API_URL','MCP_URL'],
  plugins:[react(),tailwind()],
  resolve:{alias:{'@':fileURLToPath(new URL('.',import.meta.url))}},
  server:{proxy:{'/api':process.env.VITE_API_PROXY_TARGET || 'http://127.0.0.1:3000','/mcp':process.env.VITE_API_PROXY_TARGET || 'http://127.0.0.1:3000'}}
});

import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';
import {defineConfig} from 'vite';
export default defineConfig({
  plugins:[react(),tailwind()],
  resolve:{alias:{'@':fileURLToPath(new URL('.',import.meta.url))}},
  server:{proxy:{'/api':'http://127.0.0.1:3000','/mcp':'http://127.0.0.1:3000'}}
});

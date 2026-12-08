import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';

// Em dev, o Vite serve o front e repassa /api para o `wrangler dev` (porta 8787).
export default defineConfig({
  plugins: [preact()],
  server: {
    proxy: { '/api': 'http://127.0.0.1:8787' },
  },
});

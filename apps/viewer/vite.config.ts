import { join } from 'node:path';

import { defineConfig } from 'vite';

const ROOT = import.meta.dirname;

// Two pages: the village and its status page (MODELORA.md 10.11).
export default defineConfig({
  root: ROOT,
  publicDir: join(ROOT, 'public'),
  build: {
    outDir: join(ROOT, 'dist'),
    emptyOutDir: true,
    target: 'es2023',
    rolldownOptions: {
      input: { main: join(ROOT, 'index.html'), status: join(ROOT, 'status', 'index.html') },
    },
  },
});

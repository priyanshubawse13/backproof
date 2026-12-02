import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';

// Serve `vite preview` with the same security headers as production (vercel.json),
// so CSP problems show up locally before deploy.
const vercel = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
const prodHeaders: Record<string, string> = Object.fromEntries(
  vercel.headers[0].headers.filter((h: { key: string }) => h.key !== 'Strict-Transport-Security').map((h: { key: string; value: string }) => [h.key, h.value.replace(' upgrade-insecure-requests', '')]),
);

export default defineConfig({
  plugins: [react()],
  base: './',
  worker: { format: 'es' },
  preview: { headers: prodHeaders },
  build: {
    target: 'es2022',
    sourcemap: true,
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom'],
          editor: ['@codemirror/state', '@codemirror/view', '@codemirror/language', '@codemirror/autocomplete', '@codemirror/lint', '@codemirror/commands'],
          charts: ['lightweight-charts'],
        },
      },
    },
  },
  test: { environment: 'node' },
} as any);

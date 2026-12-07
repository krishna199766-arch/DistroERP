import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      // Shared calculation code lives in the API so both sides compute identical totals.
      '@calc/purchase': fileURLToPath(new URL('../api/src/purchase/purchase-calc.ts', import.meta.url)),
      '@calc/pricing': fileURLToPath(new URL('../api/src/sales/pricing-calc.ts', import.meta.url)),
    },
  },
  server: {
    port: 5173,
    proxy: { '/api': 'http://localhost:3000' },
  },
});

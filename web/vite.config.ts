import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Em desenvolvimento o site conversa com a API da porta combinada (4009).
// Publicado, os dois saem do mesmo endereço (api/src/main.ts serve web/dist).
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: { '/v1': process.env.TRACEAGRO_API ?? 'http://localhost:4009' },
  },
});

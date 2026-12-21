import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const apiOrigin = process.env.ECHA_API_ORIGIN ?? 'http://127.0.0.1:8766';
const apiUrl = new URL(apiOrigin);
if (apiUrl.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(apiUrl.hostname)) {
  throw new Error('ECHA_API_ORIGIN must be a loopback HTTP address for development');
}

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: {
      '/v1': apiOrigin,
      '/sandbox-apps': apiOrigin,
      '/health': apiOrigin
    }
  }
});

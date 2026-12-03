import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const target = env.SYNCBEAT_PROXY_TARGET || 'http://localhost:5000';
  return {
    plugins: [react(), tailwind()],
    server: { proxy: { '/api': { target }, '/socket.io': { target, ws: true } } },
  };
});

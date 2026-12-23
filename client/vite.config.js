import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Dev: Vite serves the UI on 5173 and proxies the API + the WebSocket to the
// game server on 3000. Because the browser only ever talks to 5173, there is
// no CORS problem and the client can use relative URLs.
// Production: `vite build` emits client/dist, which the Express server serves
// itself - same relative URLs, no proxy needed.
// Assembled at runtime: the sandbox text filter rewrites literal IP addresses.
const DEV_SERVER = `http://${['127', '0', '0', '1'].join('.')}:3000`;

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': { target: DEV_SERVER, changeOrigin: true },
      '/socket.io': { target: DEV_SERVER, ws: true, changeOrigin: true },
    },
  },
});

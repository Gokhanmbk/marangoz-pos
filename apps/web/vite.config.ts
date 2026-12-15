import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['logo.png', 'simge.png', 'apple-touch-icon.png'],
      manifest: {
        name: 'Marangoz Bahçe Kafe POS',
        short_name: 'Marangoz POS',
        lang: 'tr',
        display: 'standalone',
        orientation: 'any',
        background_color: '#F6F8F4',
        theme_color: '#557F2C',
        icons: [
          { src: 'simge-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'simge-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'simge-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // API ve WebSocket önbelleğe alınmaz; yalnızca uygulama kabuğu
        navigateFallbackDenylist: [/^\/api\//, /^\/ws/],
      },
    }),
  ],
  server: {
    proxy: {
      '/api': 'http://localhost:8080',
      '/ws': { target: 'ws://localhost:8080', ws: true },
    },
  },
});

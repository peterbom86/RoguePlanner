import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      /**
       * `injectManifest` rather than `generateSW`: this app needs its own push
       * and notificationclick handlers, which a generated service worker cannot
       * provide. Workbox still injects the precache manifest into our worker.
       */
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      registerType: 'prompt',
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,svg,png,ico,webmanifest}'],
      },
      manifest: {
        name: 'RoguePlanner',
        short_name: 'RoguePlanner',
        description: 'Ugentlig kampfordeling — svar mandag, spil onsdag.',
        lang: 'da',
        start_url: '/',
        scope: '/',
        // Standalone is what makes iOS treat this as an installed app, which is
        // a precondition for receiving web push there at all.
        display: 'standalone',
        background_color: '#0f172a',
        theme_color: '#0f172a',
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
          {
            src: '/icon-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      devOptions: {
        enabled: true,
        type: 'module',
      },
    }),
  ],

  server: {
    port: 5173,
    /**
     * Proxying the API keeps the browser on a single origin in development, the
     * same as in production. That is what lets the session cookie stay
     * first-party and lets the service worker call the API with credentials.
     */
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: false,
      },
    },
  },

  build: {
    sourcemap: true,
  },
});

import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import path from 'node:path';

import { cloudflare } from "@cloudflare/vite-plugin";

const isAmplify = Boolean(
  process.env.AMPLIFY_BUILD || process.env.AWS_APP_ID || process.env.AWS_BRANCH
);

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src/workers',
      filename: 'sw.ts',
      registerType: 'autoUpdate',
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
      },
      manifest: {
        name: 'Sistema POS Sonido & Periquitos',
        short_name: 'POS Car Audio',
        description: 'Sistema POS híbrido offline-first para sonido automotriz y artículos de decoración (periquitos)',
        theme_color: '#111111',
        background_color: '#F5F0E6',
        display: 'standalone',
        orientation: 'any',
        start_url: '/',
        icons: [
          {
            src: '/icons/icon-192.svg',
            sizes: '192x192',
            type: 'image/svg+xml',
          },
          {
            src: '/icons/icon-512.svg',
            sizes: '512x512',
            type: 'image/svg+xml',
          },
        ],
      },
      devOptions: {
        enabled: true,
        type: 'module',
      },
    }),
    ...(!isAmplify ? [cloudflare()] : []),
  ],
  server: {
    allowedHosts: true,
  },
  preview: {
    allowedHosts: true,
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
});

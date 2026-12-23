import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

export default defineConfig(({command}) => {
  const isBuild = command === 'build';
  const basePath = process.env.VITE_BASE_PATH || '/';
  const normalizedBase = basePath.endsWith('/') ? basePath : `${basePath}/`;

  return {
    base: normalizedBase,
    plugins: [
      react(),
      tailwindcss(),
      ...(isBuild ? [
        VitePWA({
          registerType: 'prompt',
          injectRegister: null,
          includeAssets: [
            'icon.svg',
            'apple-touch-icon.png',
            'pwa-192x192.png',
            'pwa-512x512.png',
            'pwa-maskable-512x512.png',
          ],
          manifest: {
            id: normalizedBase,
            name: 'X-Manga | منصة المانغا الاحترافية',
            short_name: 'X-Manga',
            description: 'منصة X-Manga لقراءة المانغا ومتابعة الفصول وحفظ سجل القراءة كتطبيق متكامل.',
            theme_color: '#09090B',
            background_color: '#09090B',
            display: 'standalone',
            orientation: 'any',
            lang: 'ar',
            dir: 'rtl',
            start_url: normalizedBase,
            scope: normalizedBase,
            icons: [
              {
                src: `${normalizedBase}pwa-192x192.png`,
                sizes: '192x192',
                type: 'image/png',
                purpose: 'any',
              },
              {
                src: `${normalizedBase}pwa-512x512.png`,
                sizes: '512x512',
                type: 'image/png',
                purpose: 'any',
              },
              {
                src: `${normalizedBase}pwa-maskable-512x512.png`,
                sizes: '512x512',
                type: 'image/png',
                purpose: 'maskable',
              },
            ],
          },
          workbox: {
            clientsClaim: true,
            cleanupOutdatedCaches: true,
            maximumFileSizeToCacheInBytes: 10 * 1024 * 1024,
            globPatterns: ['**/*.{js,css,html,ico,png,svg,json,woff,woff2}'],
            globIgnores: ['**/node_modules/**/*', 'src/assets/**/*'],
            navigateFallback: `${normalizedBase}index.html`,
            navigateFallbackDenylist: [/^\/__\/auth\//, /^\/api\//, /\.zip$/i],
            runtimeCaching: [
              {
                urlPattern: /\/src\/assets\/images\/.*\.(?:jpg|jpeg|png|webp)$/i,
                handler: 'CacheFirst',
                options: {
                  cacheName: 'xmanga-bundled-artwork',
                  expiration: {
                    maxEntries: 60,
                    maxAgeSeconds: 60 * 60 * 24 * 30,
                  },
                  cacheableResponse: {
                    statuses: [0, 200],
                  },
                },
              },
              {
                urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
                handler: 'CacheFirst',
                options: {
                  cacheName: 'google-fonts-cache',
                  expiration: {
                    maxEntries: 10,
                    maxAgeSeconds: 60 * 60 * 24 * 365,
                  },
                  cacheableResponse: {
                    statuses: [0, 200],
                  },
                },
              },
              {
                urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
                handler: 'CacheFirst',
                options: {
                  cacheName: 'gstatic-fonts-cache',
                  expiration: {
                    maxEntries: 10,
                    maxAgeSeconds: 60 * 60 * 24 * 365,
                  },
                  cacheableResponse: {
                    statuses: [0, 200],
                  },
                },
              },
            ],
          },
        }),
      ] : [
        {
          name: 'pwa-register-dev-stub',
          resolveId(id: string) {
            if (id === 'virtual:pwa-register') {
              return '\0virtual:pwa-register';
            }
            return null;
          },
          load(id: string) {
            if (id === '\0virtual:pwa-register') {
              return 'export function registerSW() { return async () => {}; }';
            }
            return null;
          },
        },
      ]),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(import.meta.dirname, 'dist');
          const srcAssets = path.resolve(import.meta.dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    // Pre-bundle pre-installed React hook libraries at boot so lazy discovery
    // with HMR disabled cannot split React across mismatched .vite/deps hashes.
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client', 'lucide-react'],
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
      // Prevent Vite 8 forwardConsole from calling send() on a disabled HMR WebSocket.
      forwardConsole: process.env.DISABLE_HMR !== 'true',
    },
  };
});

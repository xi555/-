import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        // Static public assets (favicon, icons, logo) are collected cleanly from dist/ via globPatterns;
        // disabling includeAssets & includeManifestIcons avoids duplicate entries and revision mismatches.
        includeAssets: [],
        includeManifestIcons: false,
        manifestFilename: 'manifest.webmanifest',
        manifest: {
          id: '/',
          name: 'إتقان | ITQAN — إدارة مراكز تحفيظ القرآن الكريم',
          short_name: 'إتقان',
          description: 'منصة رقمية متكاملة لإدارة مراكز تحفيظ القرآن الكريم والسنة النبوية — نحو جيل قرآني متميز.',
          theme_color: '#064E3B',
          background_color: '#F8FAFC',
          display: 'standalone',
          dir: 'rtl',
          lang: 'ar',
          start_url: '/',
          scope: '/',
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          // Exclude manifest.webmanifest here because VitePWA injects it with its MD5 revision automatically
          globPatterns: ['**/*.{js,css,html,ico,png,svg,jpg,woff,woff2,wasm}'],
          globIgnores: ['**/sw.js', '**/workbox-*.js', '**/*.map'],
          // Only Vite-hashed bundle files under assets/ (e.g. assets/index-CdiaW74C.js) skip revision hashing;
          // static public files such as assets/aistudio/itqan-logo_9abd577f.jpg get a uniform MD5 revision.
          dontCacheBustURLsMatching: /^assets\/[^/]+-[A-Za-z0-9_-]{8}\./,
          maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
          cleanupOutdatedCaches: true,
          clientsClaim: true,
          skipWaiting: true,
          navigateFallback: '/index.html',
          navigateFallbackDenylist: [/^\/api\//, /^\/sw\.js$/],
          manifestTransforms: [
            async (manifestEntries) => {
              const uniqueByUrl = new Map<string, (typeof manifestEntries)[number]>();
              for (const entry of manifestEntries) {
                const normalizedUrl = entry.url.replace(/^\/+/, '');
                const normalizedEntry = { ...entry, url: normalizedUrl };
                const existing = uniqueByUrl.get(normalizedUrl);
                if (!existing) {
                  uniqueByUrl.set(normalizedUrl, normalizedEntry);
                } else if (existing.revision === null && normalizedEntry.revision !== null) {
                  uniqueByUrl.set(normalizedUrl, normalizedEntry);
                } else if (normalizedEntry.revision !== null) {
                  uniqueByUrl.set(normalizedUrl, normalizedEntry);
                }
              }
              return {
                manifest: Array.from(uniqueByUrl.values()),
                warnings: [],
              };
            },
          ],
          runtimeCaching: [
            {
              urlPattern: ({ url }) => url.pathname.startsWith('/api/'),
              handler: 'NetworkOnly',
            },
            {
              urlPattern: ({ request, url }) =>
                request.mode === 'navigate' && !url.pathname.startsWith('/api/'),
              handler: 'NetworkFirst',
              options: {
                cacheName: 'itqan-pages-cache',
                networkTimeoutSeconds: 2,
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: ({ request, url }) =>
                request.method === 'GET' &&
                !url.pathname.startsWith('/api/') &&
                (url.pathname.startsWith('/src/') ||
                  url.pathname.startsWith('/@') ||
                  url.pathname.startsWith('/node_modules/')),
              handler: 'NetworkFirst',
              options: {
                cacheName: 'itqan-assets-cache',
                networkTimeoutSeconds: 2,
                expiration: {
                  maxEntries: 500,
                  maxAgeSeconds: 60 * 60 * 24 * 30,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: ({ request, url }) =>
                request.method === 'GET' &&
                !url.pathname.startsWith('/api/') &&
                request.mode !== 'navigate',
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'itqan-assets-cache',
                expiration: {
                  maxEntries: 350,
                  maxAgeSeconds: 60 * 60 * 24 * 30,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          enabled: true,
          type: 'classic',
          navigateFallback: '/index.html',
          navigateFallbackAllowlist: [/^\/(?!api\/).*$/],
        },
      }),
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build' as const,
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, { recursive: true, force: true });
          }
        },
      },
      {
        name: 'disable-preview-hmr-websocket',
        apply: 'serve' as const,
        enforce: 'post' as const,
        transform(code: string, id: string) {
          const cleanId = id.split('?')[0].replace(/\\/g, '/');
          if (cleanId.endsWith('/vite/dist/client/client.mjs')) {
            return {
              code: code.replace(
                /createConnection:\s*\(\)\s*=>\s*new WebSocket\([^)]+\)/g,
                'createConnection: () => ({ addEventListener() {}, removeEventListener() {}, send() {}, close() {}, readyState: 1, OPEN: 1 })'
              ),
              map: null,
            };
          }
          return null;
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      hmr: false as const,
      ws: false as const,
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});

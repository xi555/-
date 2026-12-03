import '@fontsource/cairo/400.css';
import '@fontsource/cairo/500.css';
import '@fontsource/cairo/600.css';
import '@fontsource/cairo/700.css';
import '@fontsource/amiri/400.css';
import '@fontsource/amiri/700.css';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/600.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './firebase/client.ts';
import './index.css';

declare global {
  interface Window {
    __itqanSwOfflineReady?: boolean;
  }
}

let cacheWarmInFlight = false;

async function warmOfflineCache(): Promise<void> {
  if (cacheWarmInFlight) return;
  if (typeof window === 'undefined' || !('caches' in window)) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  cacheWarmInFlight = true;

  try {
    const assetCache = await caches.open('itqan-assets-cache');
    const pageCache = await caches.open('itqan-pages-cache');
    const origin = window.location.origin;

    // Warm root navigation shell
    for (const pagePath of ['/', '/index.html']) {
      try {
        const existingPage = await pageCache.match(pagePath);
        if (!existingPage) {
          const res = await fetch(pagePath, { credentials: 'same-origin' });
          if (res.ok) await pageCache.put(pagePath, res.clone());
        }
      } catch {
        // ignore individual page warm failure
      }
    }

    const urls = new Set<string>([
      `${origin}/manifest.webmanifest`,
      `${origin}/favicon.ico`,
      `${origin}/pwa-192x192.png`,
      `${origin}/pwa-512x512.png`,
      `${origin}/pwa-maskable-512x512.png`,
      `${origin}/apple-touch-icon.png`,
      `${origin}/assets/aistudio/itqan-logo_9abd577f.jpg`,
    ]);

    if (typeof performance !== 'undefined' && typeof performance.getEntriesByType === 'function') {
      const entries = performance.getEntriesByType('resource') as PerformanceResourceTiming[];
      for (const entry of entries) {
        if (!entry.name) continue;
        try {
          const u = new URL(entry.name);
          if (u.origin === origin && !u.pathname.startsWith('/api/')) {
            urls.add(u.href);
          }
        } catch {
          // ignore malformed URL
        }
      }
    }

    await Promise.allSettled(
      Array.from(urls).map(async (url) => {
        const matched = await assetCache.match(url);
        if (matched) return;
        const res = await fetch(url, { credentials: 'same-origin' });
        if (res.ok) {
          await assetCache.put(url, res.clone());
        }
      })
    );

    window.__itqanSwOfflineReady = true;
    window.dispatchEvent(new Event('itqan-sw-offline-ready'));
  } catch {
    // ignore cache warm failure
  } finally {
    cacheWarmInFlight = false;
  }
}

try {
  registerSW({
    immediate: true,
    onOfflineReady() {
      window.__itqanSwOfflineReady = true;
      window.dispatchEvent(new Event('itqan-sw-offline-ready'));
      void warmOfflineCache();
    },
  });

  if (typeof navigator !== 'undefined' && navigator.serviceWorker) {
    navigator.serviceWorker.ready
      .then(() => {
        setTimeout(() => void warmOfflineCache(), 1000);
        setTimeout(() => void warmOfflineCache(), 3500);
      })
      .catch(() => {});
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      void warmOfflineCache();
    });
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('load', () => {
      setTimeout(() => void warmOfflineCache(), 800);
    });
  }
} catch {
  // Service worker registration skipped if unsupported in environment
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);

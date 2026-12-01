import dotenv from 'dotenv';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { createApiApp, ensureServerReady } from './server/app.ts';
import { persistDbNow } from './server/db.ts';

dotenv.config();

const PORT = Number(process.env.PORT || 3000);

async function startServer() {
  const app = createApiApp();
  void ensureServerReady().catch((err) => {
    console.error('[ITQAN DB] Initial background warm-up warning:', err instanceof Error ? err.message : err);
  });

  // Vite or static production build
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const serverDir = path.dirname(fileURLToPath(import.meta.url));
    const distPath = fs.existsSync(path.resolve(serverDir, 'dist'))
      ? path.resolve(serverDir, 'dist')
      : path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (req, res, next) => {
        if (req.path.startsWith('/api')) {
          next();
          return;
        }
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`ITQAN server listening on http://0.0.0.0:${PORT}`);
  });

  const flushAndExit = (signal: string) => {
    try {
      persistDbNow();
    } catch (err) {
      console.error(`[ITQAN DB] Flush failed during ${signal}:`, err);
    }
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 500).unref();
  };

  process.on('SIGINT', () => flushAndExit('SIGINT'));
  process.on('SIGTERM', () => flushAndExit('SIGTERM'));
  process.on('SIGHUP', () => flushAndExit('SIGHUP'));
  process.on('beforeExit', () => {
    try {
      persistDbNow();
    } catch {
      // ignore flush failure on exit
    }
  });
}

startServer().catch((err) => {
  console.error('Failed to start ITQAN server:', err);
  process.exit(1);
});

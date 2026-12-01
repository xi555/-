import type { IncomingMessage, ServerResponse } from 'http';
import type express from 'express';
import { createApiApp } from '../server/app.ts';

let cachedApp: express.Express | null = null;

function getApp(): express.Express {
  if (!cachedApp) {
    cachedApp = createApiApp();
  }
  return cachedApp;
}

function getHeaderString(req: IncomingMessage, name: string): string {
  const val = req.headers[name];
  if (Array.isArray(val)) return val[0] || '';
  return typeof val === 'string' ? val : '';
}

/**
 * Ensures Express always receives the true `/api/...` pathname even if a host
 * rewrite or Vercel route parameter passed `/api/index`, `/api/[...route]`, or
 * stripped the `/api` prefix.
 */
export function normalizeVercelRequestUrl(req: IncomingMessage & { url?: string }): string {
  const rawUrl = req.url || '/api';
  let parsed: URL;
  try {
    parsed = new URL(rawUrl, 'http://localhost');
  } catch {
    return rawUrl.startsWith('/api') ? rawUrl : `/api${rawUrl.startsWith('/') ? '' : '/'}${rawUrl}`;
  }

  const pathname = parsed.pathname;

  // Preserve real /api/* paths directly unless they are Vercel internal target names
  if (
    pathname.startsWith('/api') &&
    pathname !== '/api/index' &&
    pathname !== '/api/[...route]'
  ) {
    return rawUrl;
  }

  // Check explicit original-URL headers set by proxies/rewrites
  const candidateHeaders = [
    getHeaderString(req, 'x-vercel-original-url'),
    getHeaderString(req, 'x-forwarded-uri'),
    getHeaderString(req, 'x-rewrite-url'),
    getHeaderString(req, 'x-matched-path'),
  ];

  for (const candidate of candidateHeaders) {
    if (!candidate) continue;
    try {
      const candidateUrl = new URL(candidate, 'http://localhost');
      if (
        candidateUrl.pathname.startsWith('/api') &&
        candidateUrl.pathname !== '/api/index' &&
        candidateUrl.pathname !== '/api/[...route]' &&
        !candidateUrl.pathname.includes('[...')
      ) {
        if (!candidateUrl.search && parsed.search) {
          return `${candidateUrl.pathname}${parsed.search}`;
        }
        return `${candidateUrl.pathname}${candidateUrl.search}`;
      }
    } catch {
      // ignore invalid header URI
    }
  }

  // Reconstruct from catch-all / rewrite query params if present
  const routeParts = [
    ...parsed.searchParams.getAll('route'),
    ...parsed.searchParams.getAll('match'),
    ...parsed.searchParams.getAll('...route'),
  ].filter(Boolean);

  if (routeParts.length > 0) {
    const cleanParams = new URLSearchParams(parsed.searchParams);
    cleanParams.delete('route');
    cleanParams.delete('match');
    cleanParams.delete('...route');
    const qs = cleanParams.toString();
    const joined = routeParts.map((p) => p.replace(/^\/+|\/+$/g, '')).filter(Boolean).join('/');
    return `/api/${joined}${qs ? `?${qs}` : ''}`;
  }

  if (!pathname.startsWith('/api')) {
    const fixedPath = pathname === '/' ? '/api' : `/api${pathname}`;
    return `${fixedPath}${parsed.search}`;
  }

  return rawUrl;
}

export function vercelApiHandler(
  req: IncomingMessage & { url?: string },
  res: ServerResponse
): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      res.removeListener('finish', done);
      res.removeListener('close', done);
      resolve();
    };

    res.on('finish', done);
    res.on('close', done);

    try {
      req.url = normalizeVercelRequestUrl(req);
      const app = getApp();
      app(req as unknown as express.Request, res as unknown as express.Response);
    } catch (err) {
      console.error('[ITQAN Vercel Handler Error]', err);
      if (!res.headersSent) {
        res.statusCode = 500;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.end(
          JSON.stringify({
            error: err instanceof Error ? err.message : 'حدث خطأ داخلي في الخادم',
          })
        );
      }
      done();
    }
  });
}

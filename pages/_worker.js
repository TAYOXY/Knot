/*
 * Cloudflare Pages entry point.
 *
 * Pages serves the built client from `web/dist`. API calls and the realtime
 * WebSocket are proxied to the Worker, which owns D1, KV and the Durable
 * Object. Keeping everything same-origin means cookies, CSP and relative URLs
 * behave exactly like they do on the Worker itself.
 */

const BACKEND = 'https://knot.tescrobotics.workers.dev';

const CSP = [
  "default-src 'self'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "script-src 'self'",
  "connect-src 'self' ws: wss:",
  "font-src 'self' data:",
  "frame-ancestors 'none'",
].join('; ');

function isApi(pathname) {
  return pathname === '/ws' || pathname === '/api' || pathname.startsWith('/api/');
}

function looksLikePage(pathname) {
  const last = pathname.split('/').pop() || '';
  return !last.includes('.');
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (isApi(url.pathname)) {
      const target = new URL(BACKEND);
      target.pathname = url.pathname;
      target.search = url.search;

      // Reuse the original request (headers, body, Upgrade) with a new host.
      return fetch(new Request(target, request));
    }

    let response = await env.ASSETS.fetch(request);

    // Client-side routes such as /join/<code> have no file extension.
    if (
      response.status === 404 &&
      request.method === 'GET' &&
      looksLikePage(url.pathname)
    ) {
      response = await env.ASSETS.fetch(
        new Request(new URL('/index.html', url), request),
      );
    }

    const headers = new Headers(response.headers);
    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('X-Frame-Options', 'DENY');
    headers.set('Referrer-Policy', 'no-referrer');
    headers.set('Permissions-Policy', 'camera=(), geolocation=()');

    if ((headers.get('content-type') || '').includes('text/html')) {
      headers.set('Content-Security-Policy', CSP);
      headers.set('Cache-Control', 'no-cache');
    }

    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  },
};

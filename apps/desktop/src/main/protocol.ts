import { join, normalize, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, net, protocol } from 'electron';

const SCHEME = 'sambung-app';
const ORIGIN = `${SCHEME}://ui`;

const SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "font-src 'self'",
  "img-src 'self' data:",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

/** Set by electron-vite while developing. Never used in an installed app. */
const devServerUrl = app.isPackaged ? undefined : process.env['ELECTRON_RENDERER_URL'];

export const startUrl = () => devServerUrl ?? `${ORIGIN}/index.html`;

export function isAppUrl(url: string): boolean {
  const parsed = URL.parse(url);
  if (!parsed) return false;
  if (devServerUrl) return parsed.origin === new URL(devServerUrl).origin;
  return parsed.protocol === `${SCHEME}:` && parsed.host === 'ui';
}

/** Has to run before the app is ready. */
export function registerAppScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: SCHEME, privileges: { standard: true, secure: true } },
  ]);
}

/** Serves the interface from a private origin with a strict policy, instead of file://. */
export function serveInterface(): void {
  const root = join(import.meta.dirname, '../renderer');
  protocol.handle(SCHEME, async (request) => {
    const { pathname } = new URL(request.url);
    const file = normalize(join(root, decodeURIComponent(pathname)));
    if (!isAppUrl(request.url) || !file.startsWith(root + sep)) {
      return new Response(null, { status: 404 });
    }
    const response = await net.fetch(pathToFileURL(file).toString());
    const headers = new Headers(response.headers);
    headers.set('Content-Security-Policy', SECURITY_POLICY);
    headers.set('X-Content-Type-Options', 'nosniff');
    return new Response(response.body, { status: response.status, headers });
  });
}

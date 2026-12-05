import { Request, Response, NextFunction } from 'express';
import { createHash, timingSafeEqual } from 'crypto';

/** Only health is open without loopback/token. Consumer banners/prompt live on backend-api. */
const PUBLIC_READ_PATHS = new Set([
  '/api/health',
]);

function isLoopbackAddress(ip: string | undefined): boolean {
  if (!ip) return false;
  const normalized = ip.trim().toLowerCase().replace(/^::ffff:/, '');
  return (
    normalized === '127.0.0.1' ||
    normalized === '::1' ||
    normalized === 'localhost'
  );
}

function clientIsLocal(req: Request): boolean {
  // Prefer the socket peer — Express `req.ip` can be spoofed when trust proxy is on.
  const remote = req.socket?.remoteAddress;
  if (isLoopbackAddress(remote)) return true;
  if (isLoopbackAddress(req.ip)) return true;
  return false;
}

/**
 * Local control plane:
 * - Health GET/HEAD is always open.
 * - Loopback (127.0.0.1 / ::1) is trusted — no token required.
 * - Non-local requests require ADMIN_ACCESS_TOKEN (≥32 chars) via X-Admin-Token.
 * - Public consumer engagement GETs are served by backend-api, not this process.
 */
export function adminNetworkGuard(req: Request, res: Response, next: NextFunction): void {
  const path = req.path.toLowerCase().replace(/\/+$/, '');
  if (path !== '/api' && !path.startsWith('/api/')) return next();
  if ((req.method === 'GET' || req.method === 'HEAD') && PUBLIC_READ_PATHS.has(path)) return next();

  if (clientIsLocal(req)) {
    return next();
  }

  const expected = process.env.ADMIN_ACCESS_TOKEN;
  if (!expected || expected.length < 32) {
    res.status(503).json({ error: 'ADMIN_ACCESS_NOT_CONFIGURED' });
    return;
  }
  const supplied = req.headers?.['x-admin-token'];
  if (typeof supplied !== 'string' || !timingSafeEqual(
    createHash('sha256').update(supplied).digest(),
    createHash('sha256').update(expected).digest(),
  )) {
    res.status(403).json({ error: 'FORBIDDEN_NETWORK_BOUNDARY' });
    return;
  }
  next();
}

import type { NextFunction, Request, Response } from 'express';

export function httpsMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  // Plain HTTP is strictly permitted on GET /ping for constrained IoT hardware.
  // Never emit HSTS headers on /ping so clients do not upgrade future pings to HTTPS.
  if (req.method === 'GET' && (req.path === '/ping' || req.path === '/ping/')) {
    next();
    return;
  }

  if (process.env.ENFORCE_HTTPS === 'true' && !req.secure) {
    const host = req.headers.host;
    if (!host) {
      res.status(403).json({ error: 'HTTPS is required' });
      return;
    }

    res.redirect(308, `https://${host}${req.originalUrl}`);
    return;
  }

  next();
}

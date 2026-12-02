import type { NextFunction, Request, Response } from 'express';

export function httpsMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  // Plain HTTP is strictly permitted on /ping for constrained IoT hardware.
  // Never emit HSTS headers on /ping so clients do not upgrade future pings to HTTPS.
  if (req.path === '/ping') {
    next();
    return;
  }

  if (process.env.ENFORCE_HTTPS === 'true') {
    const forwardedProto = req.headers['x-forwarded-proto'];
    const isForwardedHttps =
      typeof forwardedProto === 'string' &&
      forwardedProto.split(',')[0]?.trim().toLowerCase() === 'https';

    if (!req.secure && !isForwardedHttps) {
      const host = req.headers.host;
      if (!host) {
        res.status(403).json({ error: 'HTTPS is required' });
        return;
      }

      res.redirect(308, `https://${host}${req.originalUrl}`);
      return;
    }
  }

  next();
}

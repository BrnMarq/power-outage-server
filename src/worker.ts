/// <reference types="@cloudflare/workers-types" />
import { handleAsNodeRequest } from 'cloudflare:node';
import { app } from './app.js';
import { evaluateOutages } from './services/outage.service.js';

const WORKER_PORT = 3000;

export interface Env {
  DATABASE_URL: string;
  ENFORCE_HTTPS?: string;
}

app.listen(WORKER_PORT);

export default {
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<Response> {
    if (env.DATABASE_URL) {
      process.env.DATABASE_URL = env.DATABASE_URL;
    }
    if (env.ENFORCE_HTTPS !== undefined) {
      process.env.ENFORCE_HTTPS = env.ENFORCE_HTTPS;
    }

    const url = new URL(request.url);
    const isPingRoute =
      request.method === 'GET' &&
      (url.pathname === '/api/v1/ping' || url.pathname === '/api/v1/ping/');

    // Plain HTTP is strictly permitted on GET /api/v1/ping for constrained IoT hardware.
    // Never emit HSTS headers on /api/v1/ping so clients do not upgrade future pings to HTTPS.
    if (!isPingRoute && env.ENFORCE_HTTPS === 'true' && url.protocol !== 'https:') {
      if (!url.host) {
        return new Response(JSON.stringify({ error: 'HTTPS is required' }), {
          status: 403,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      return Response.redirect(
        `https://${url.host}${url.pathname}${url.search}`,
        308,
      );
    }

    const forwardedHeaders = new Headers(request.headers);
    forwardedHeaders.set('x-forwarded-proto', url.protocol.replace(':', ''));

    const forwardedRequest = new Request(request, {
      headers: forwardedHeaders,
    });

    const response = await handleAsNodeRequest(
      WORKER_PORT,
      forwardedRequest,
      env,
      ctx,
    );

    if (isPingRoute && response.headers.has('strict-transport-security')) {
      const headers = new Headers(response.headers);
      headers.delete('strict-transport-security');
      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
    }

    return response;
  },

  scheduled(
    _controller: ScheduledController,
    env: Env,
    ctx: ExecutionContext,
  ): void {
    ctx.waitUntil(
      evaluateOutages(env.DATABASE_URL).catch((error: unknown) => {
        console.error('Error during scheduled outage evaluation:', error);
      }),
    );
  },
};

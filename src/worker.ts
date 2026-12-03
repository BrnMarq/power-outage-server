/// <reference types="@cloudflare/workers-types" />
import {
  evaluateOutages,
  getZonesStatus,
  handleNodePing,
} from './services/outage.service.js';

const UUID_V4_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface Env {
  DATABASE_URL: string;
  ENFORCE_HTTPS?: string;
}

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const isPingRoute =
      request.method === 'GET' &&
      (url.pathname === '/api/v1/ping' || url.pathname === '/api/v1/ping/');

    // Plain HTTP is strictly permitted on GET /api/v1/ping for constrained IoT hardware.
    // Never emit HSTS headers on /api/v1/ping so clients do not upgrade future pings to HTTPS.
    if (!isPingRoute && env.ENFORCE_HTTPS === 'true' && url.protocol !== 'https:') {
      if (!url.host) {
        return jsonResponse({ error: 'HTTPS is required' }, 403);
      }

      return Response.redirect(
        `https://${url.host}${url.pathname}${url.search}`,
        308,
      );
    }

    if (isPingRoute) {
      const nodeIds = url.searchParams.getAll('id');
      const nodeId = nodeIds.length === 1 ? nodeIds[0] : undefined;

      if (!nodeId || !UUID_V4_REGEX.test(nodeId)) {
        return jsonResponse(
          { error: 'Invalid or missing node id (UUID v4 required)' },
          400,
        );
      }

      try {
        const found = await handleNodePing(nodeId, env.DATABASE_URL);
        if (!found) {
          return jsonResponse({ error: 'Node not found' }, 404);
        }

        return new Response('OK', {
          status: 200,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
      } catch (error: unknown) {
        console.error('Error handling node ping:', error);
        return jsonResponse({ error: 'Internal server error' }, 500);
      }
    }

    if (request.method === 'GET' && url.pathname === '/api/v1/status') {
      try {
        const status = await getZonesStatus(env.DATABASE_URL);
        return jsonResponse(status, 200);
      } catch (error: unknown) {
        console.error('Error fetching zones status:', error);
        return jsonResponse({ error: 'Internal server error' }, 500);
      }
    }

    return jsonResponse({ error: 'Not found' }, 404);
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

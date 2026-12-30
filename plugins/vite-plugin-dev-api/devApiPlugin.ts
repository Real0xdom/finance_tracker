import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin, ViteDevServer } from 'vite';

type Handler = (request: Request) => Response | Promise<Response>;

/**
 * Serves the Vercel functions in /api during `vite dev`, so the AI chat and MCP endpoint work locally.
 * Functions use the web standard signature: export const POST = (request: Request) => Response.
 */
export const devApiPlugin = (env: Record<string, string | undefined>): Plugin => ({
  name: 'ocular-dev-api',
  apply: 'serve',
  configureServer: (server: ViteDevServer) => {
    // expose .env values (e.g. GEMINI_API_KEY) to the functions like Vercel does
    for (const [key, value] of Object.entries(env)) {
      if (value !== undefined && process.env[key] === undefined) process.env[key] = value;
    }

    server.middlewares.use(async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
      const match = /^\/api\/([a-z0-9-]+)(?:[/?]|$)/i.exec(req.url ?? '');
      if (!match) return next();

      try {
        const mod = (await server.ssrLoadModule(`/api/${match[1]}.ts`)) as Record<string, Handler | undefined>;
        const handler = mod[req.method ?? 'GET'];

        if (!handler) {
          res.statusCode = 405;
          return res.end();
        }

        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(chunk as Buffer);
        const body = chunks.length ? Buffer.concat(chunks) : undefined;

        const headers = new Headers();
        for (const [key, value] of Object.entries(req.headers)) {
          if (typeof value === 'string') headers.set(key, value);
          else if (Array.isArray(value)) headers.set(key, value.join(', '));
        }

        const request = new Request(`http://${req.headers.host ?? 'localhost'}${req.url}`, {
          method: req.method,
          headers,
          body: body && !['GET', 'HEAD'].includes(req.method ?? '') ? body : undefined
        });

        const response = await handler(request);
        res.statusCode = response.status;
        response.headers.forEach((value, key) => res.setHeader(key, value));
        res.end(Buffer.from(await response.arrayBuffer()));
      } catch (err) {
        server.ssrFixStacktrace(err as Error);
        // eslint-disable-next-line no-console
        console.error(err);
        res.statusCode = 500;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ error: (err as Error).message }));
      }
    });
  }
});

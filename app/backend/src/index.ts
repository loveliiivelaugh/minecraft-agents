import { cors } from 'hono/cors';
import { logger } from 'hono/logger';
import { poweredBy } from 'hono/powered-by';
import { prettyJSON } from 'hono/pretty-json';
import { secureHeaders } from 'hono/secure-headers';
import { bearerAuth } from 'hono/bearer-auth';
import { showRoutes } from 'hono/dev'
import { OpenAPIHono } from '@hono/zod-openapi';
import { websocket } from 'hono/bun';
import { swaggerUI } from '@hono/swagger-ui';
import { apiReference } from '@scalar/hono-api-reference';

import { corsConfig } from '../config/clients.config';
import { routes } from './routes';


// Server
const port = Bun.env.PORT || 5101;

const app = new OpenAPIHono();


app.onError((err, c) => {
  console.error('💥 Uncaught error:', err);
  return c.json({ error: 'internal_error', message: String(err) }, 500);
});

// Middleware
app.use(logger());
app.use(poweredBy());
app.use(cors(corsConfig));
// app.use(cors({ origin: "*" }));
app.use(prettyJSON({ space: 4 }));
app.use(secureHeaders());

// Optional auth if MASTER_API_KEY is provided
if (Bun.env.MASTER_API_KEY) {
  app.use('*', bearerAuth({ token: Bun.env.MASTER_API_KEY }));
}

const exposeDocs = Bun.env.EXPOSE_API_DOCS === 'true' || Bun.env.NODE_ENV !== 'production';
if (exposeDocs) {
  app.get('/ui', swaggerUI({ url: '/openapi.json' }));
  app.get('/ui2', apiReference({ theme: 'kepler', spec: { url: '/openapi.json' } }));
  app.doc('/openapi.json', {
    openapi: '3.1.0',
    info: { title: 'Minecraft Cockpit API', version: '1.0.0' }
  });
}

// Routes
app.route('/', routes);

showRoutes(app, { verbose: true });

export default { 
  port, 
  fetch: app.fetch,
  websocket
};

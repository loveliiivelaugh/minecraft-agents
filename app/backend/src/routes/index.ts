import { OpenAPIHono } from '@hono/zod-openapi';
import { minecraftRoutes } from './minecraft.routes';

const routes = new OpenAPIHono();

routes.get('/', (c) => c.json({ name: 'minecraft-cockpit-api', status: 'ok' }));
routes.get('/health', (c) => c.json({ status: 'ok', service: 'minecraft-cockpit-api' }));
routes.route('/api/v1/minecraft', minecraftRoutes);

export { routes };

import { type RouteConfig, route } from '@react-router/dev/routes';

export default [
    route('api/websocket', 'routes/api.websocket.ts'),
    route('api/broadcast', 'routes/api.broadcast.ts'),
] satisfies RouteConfig;

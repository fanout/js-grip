import { type RouteConfig, route } from '@react-router/dev/routes';

export default [
    route('api/stream', 'routes/api.stream.ts'),
    route('api/publish', 'routes/api.publish.ts'),
] satisfies RouteConfig;

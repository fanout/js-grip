import { reactRouter } from '@react-router/dev/vite';
import { defineConfig } from 'vite';

export default defineConfig({
    plugins: [reactRouter()],
    resolve: {
        tsconfigPaths: true,
    },
    server: {
        // The Pushpin routes file sends requests to 127.0.0.1:3000.
        host: '127.0.0.1',
        port: 3000,
    },
});

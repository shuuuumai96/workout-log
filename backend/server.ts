import { createApp } from './app.js';

const DEFAULT_PORT = 3000;
const app = await createApp();

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    void app.close();
  });
}

await app.listen({
  port: Number(process.env.PORT || DEFAULT_PORT),
  host: process.env.HOST || '127.0.0.1',
});

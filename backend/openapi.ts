import { writeFileSync } from 'node:fs';
import { createApp } from './app.js';

const app = await createApp(':memory:');

writeFileSync(
  'docs/openapi.json',
  JSON.stringify(app.swagger(), null, 2) + '\n',
);
await app.close();

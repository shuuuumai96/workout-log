import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'sqlite',
  schema: './backend/db/schema.ts',
  out: './backend/db/drizzle',
  dbCredentials: {
    url: process.env.DATABASE_PATH || 'data/workout.db',
  },
});

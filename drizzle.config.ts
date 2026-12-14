import { defineConfig } from 'drizzle-kit'

// `npm run db:generate` writes a migration to drizzle/ from changes to the schema.
export default defineConfig({
  dialect: 'sqlite',
  schema: './src/lib/schema.ts',
  out: './drizzle',
})

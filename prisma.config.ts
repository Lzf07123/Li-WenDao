import { defineConfig } from 'prisma/config'
export default defineConfig({
  schema: 'packages/database/prisma/schema.prisma',
  datasource: { url: process.env.DATABASE_URL ?? 'postgresql://localhost/wendao' }
})

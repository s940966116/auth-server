import { defineConfig } from 'prisma/config'
import { TEST_DATABASE_URL } from './tests/helpers/env.ts'

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: { url: TEST_DATABASE_URL },
})

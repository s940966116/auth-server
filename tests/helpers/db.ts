import { createDb, type Db } from '../../src/db.ts'
import { TEST_DATABASE_URL } from './env.ts'

export function testDb(): Db {
  return createDb(TEST_DATABASE_URL)
}

export async function resetDb(db: Db): Promise<void> {
  await db.$executeRawUnsafe('TRUNCATE TABLE "User", "OidcPayload"')
}

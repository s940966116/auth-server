import { createUser, EmailTakenError, normalizeEmail } from '../src/accounts/accounts.ts'
import { createDb } from '../src/db.ts'

const DEMO = { email: 'demo@star.dev', password: 'Password123!', displayName: 'Demo' }
const USAGE = 'Usage: npm run user:create -- <email> <password> <displayName>\n       npm run user:create -- --demo'

function parseArgs(args: string[]): { email: string; password: string; displayName: string } | null {
  if (args.length === 1 && args[0] === '--demo') return DEMO
  if (args.length !== 3) return null
  const [email, password, displayName] = args
  if (!email.includes('@') || password.length === 0 || displayName.trim().length === 0) return null
  return { email, password, displayName: displayName.trim() }
}

async function main(): Promise<number> {
  const input = parseArgs(process.argv.slice(2))
  if (!input) {
    console.error(USAGE)
    return 1
  }

  const databaseUrl = process.env.DATABASE_URL
  if (!databaseUrl) {
    console.error('DATABASE_URL is not set')
    return 1
  }

  const db = createDb(databaseUrl)
  try {
    const user = await createUser(db, input)
    console.log(`Created user ${user.email}`)
    return 0
  } catch (error) {
    if (error instanceof EmailTakenError) {
      console.error(`User already exists: ${normalizeEmail(input.email)}`)
      return 1
    }
    console.error(`Failed to create user (${error instanceof Error ? error.name : 'unknown error'})`)
    return 1
  } finally {
    await db.$disconnect()
  }
}

process.exitCode = await main()

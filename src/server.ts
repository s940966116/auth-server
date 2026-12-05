import { readFileSync } from 'node:fs'
import { createApp } from './app.ts'
import { loadConfig } from './config.ts'
import { createDb } from './db.ts'
import { purgeExpired } from './oidc/adapter.ts'
import { createProvider } from './oidc/provider.ts'

const PURGE_INTERVAL_MS = 10 * 60 * 1000

function readJwks(file: string): { keys: object[] } {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      console.error('Signing keys not found. Run `npm run keys:generate` first.')
      process.exit(1)
    }
    throw error
  }
}

const config = loadConfig(process.env)
const db = createDb(config.databaseUrl)
const provider = createProvider({ config, db, jwks: readJwks(config.jwksFile) })
const app = createApp({ config, db, provider })

setInterval(() => {
  purgeExpired(db).catch(() => console.error('Failed to purge expired OIDC records'))
}, PURGE_INTERVAL_MS).unref()

const server = app.listen(config.port, () => {
  console.log(`auth-server listening on port ${config.port}`)
})

let shuttingDown = false

function shutdown(signal: string) {
  if (shuttingDown) return
  shuttingDown = true
  console.log(`${signal} received, shutting down`)
  server.close(async () => {
    await db.$disconnect()
    process.exit(0)
  })
  server.closeIdleConnections()
}

process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT', () => shutdown('SIGINT'))

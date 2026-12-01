import { createApp } from './app.ts'
import { loadConfig } from './config.ts'
import { createDb } from './db.ts'

const config = loadConfig(process.env)
const db = createDb(config.databaseUrl)
const app = createApp({ config, db })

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

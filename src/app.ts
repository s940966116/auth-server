import express, { type ErrorRequestHandler, type Express } from 'express'
import helmet from 'helmet'
import type { Config } from './config.ts'
import type { Db } from './db.ts'

export type AppDeps = { config: Config; db: Db }

export function createApp({ db }: AppDeps): Express {
  const app = express()
  app.disable('x-powered-by')
  app.use(helmet())

  const api = express.Router()
  api.use(express.json({ limit: '10kb' }))

  api.get('/health', async (_req, res) => {
    try {
      await db.$queryRaw`SELECT 1`
      res.json({ status: 'ok' })
    } catch {
      res.status(503).json({ status: 'error' })
    }
  })

  api.use((_req, res) => {
    res.status(404).json({ error: 'NOT_FOUND' })
  })

  app.use('/api', api)

  const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
    const status = typeof error?.status === 'number' && error.status >= 400 && error.status < 500 ? error.status : 500
    res.status(status).json({ error: status === 500 ? 'INTERNAL_ERROR' : 'BAD_REQUEST' })
  }
  app.use(errorHandler)

  return app
}

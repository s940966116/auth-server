import express, { type ErrorRequestHandler, type Express } from 'express'
import type { Store } from 'express-rate-limit'
import helmet from 'helmet'
import type Provider from 'oidc-provider'
import type { Config } from './config.ts'
import type { Db } from './db.ts'
import { createInteractionRouter } from './interaction/router.ts'

export type AppDeps = { config: Config; db: Db; provider: Provider; rateLimitStore?: Store }

export function createApp({ config, db, provider, rateLimitStore }: AppDeps): Express {
  const app = express()
  app.disable('x-powered-by')
  app.set('trust proxy', 'loopback')

  const secureHeaders = helmet()
  const secureHeadersNoCsp = helmet({ contentSecurityPolicy: false })
  app.use((req, res, next) => (req.path.startsWith('/oidc') ? secureHeadersNoCsp : secureHeaders)(req, res, next))

  app.use('/oidc', provider.callback())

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

  api.use(createInteractionRouter({ config, db, provider, rateLimitStore }))

  api.use((_req, res) => {
    res.status(404).json({ error: 'NOT_FOUND' })
  })

  app.use('/api', api)

  const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
    const isClientError = typeof error?.status === 'number' && error.status >= 400 && error.status < 500
    if (isClientError) {
      res.status(400).json({ error: 'INVALID_REQUEST' })
      return
    }
    console.error(error)
    res.status(500).json({ error: 'INTERNAL_ERROR' })
  }
  app.use(errorHandler)

  return app
}

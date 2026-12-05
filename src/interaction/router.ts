import { Router, type Request, type Response } from 'express'
import { rateLimit, type Store } from 'express-rate-limit'
import Provider, { errors } from 'oidc-provider'
import { z } from 'zod'
import { verifyCredentials } from '../accounts/accounts.ts'
import type { Config } from '../config.ts'
import type { Db } from '../db.ts'
import { findClient, getDefaultClient } from '../oidc/clients.ts'

export type InteractionRouterDeps = { config: Config; db: Db; provider: Provider; rateLimitStore?: Store }

const loginSchema = z.object({
  email: z.string().min(1).max(254),
  password: z.string().min(1).max(1024),
  rememberMe: z.boolean().default(false),
})

type Interaction = Awaited<ReturnType<Provider['interactionDetails']>>

export function createInteractionRouter({ config, db, provider, rateLimitStore }: InteractionRouterDeps): Router {
  const router = Router()

  const loginLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: config.loginRateLimitPerMinute,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    store: rateLimitStore,
    handler: (_req, res) => {
      res.status(429).json({ error: 'RATE_LIMITED' })
    },
  })

  async function findInteraction(req: Request, res: Response): Promise<Interaction | undefined> {
    try {
      const interaction = await provider.interactionDetails(req, res)
      return interaction.uid === req.params.id ? interaction : undefined
    } catch (error) {
      if (error instanceof errors.SessionNotFound) return undefined
      throw error
    }
  }

  function interactionNotFound(res: Response): void {
    res.status(404).json({ error: 'INTERACTION_NOT_FOUND' })
  }

  router.get('/start', (_req, res) => {
    res.redirect(302, getDefaultClient(config).startUrl)
  })

  router.get('/interaction/:id', async (req, res) => {
    const interaction = await findInteraction(req, res)
    const client = interaction && findClient(config, String(interaction.params.client_id))
    if (!client) return interactionNotFound(res)
    res.json({ clientName: client.displayName })
  })

  router.post('/interaction/:id/login', loginLimiter, async (req, res) => {
    const body = req.is('application/json') ? loginSchema.safeParse(req.body) : undefined
    if (!body?.success) {
      res.status(400).json({ error: 'INVALID_REQUEST' })
      return
    }

    const interaction = await findInteraction(req, res)
    if (!interaction) return interactionNotFound(res)

    const result = await verifyCredentials(db, body.data.email, body.data.password)
    if (!result.ok) {
      res.status(401).json({ error: 'INVALID_CREDENTIALS' })
      return
    }

    try {
      const redirectTo = await provider.interactionResult(req, res, {
        login: { accountId: result.userId, remember: body.data.rememberMe },
      })
      res.json({ redirectTo })
    } catch (error) {
      if (error instanceof errors.SessionNotFound) return interactionNotFound(res)
      throw error
    }
  })

  return router
}

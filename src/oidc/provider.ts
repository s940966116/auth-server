import Provider, { type Configuration } from 'oidc-provider'
import { findUserById } from '../accounts/accounts.ts'
import type { Config } from '../config.ts'
import type { Db } from '../db.ts'
import { createAdapter } from './adapter.ts'
import { getClients } from './clients.ts'

const MINUTE = 60
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

export type ProviderDeps = { config: Config; db: Db; jwks: { keys: object[] } }

export function createProvider({ config, db, jwks }: ProviderDeps): Provider {
  const secure = config.nodeEnv === 'production'

  const configuration: Configuration = {
    adapter: createAdapter(db),
    clients: getClients(config).map((client) => ({
      client_id: client.clientId,
      client_secret: client.clientSecret,
      redirect_uris: client.redirectUris,
      post_logout_redirect_uris: client.postLogoutRedirectUris,
      grant_types: ['authorization_code'],
      response_types: ['code'],
      token_endpoint_auth_method: 'client_secret_basic',
    })),
    responseTypes: ['code'],
    pkce: { required: () => true },
    cookies: {
      keys: config.cookieKeys,
      long: { secure },
      short: { secure, path: '/' },
    },
    interactions: {
      url: (_ctx, interaction) => `/login?interaction=${interaction.uid}`,
    },
    features: {
      devInteractions: { enabled: false },
      rpInitiatedLogout: { enabled: true },
    },
    claims: {
      openid: ['sub'],
      email: ['email', 'email_verified'],
      profile: ['name'],
    },
    scopes: ['openid', 'email', 'profile'],
    findAccount: async (_ctx, id) => {
      const user = await findUserById(db, id)
      if (!user) return undefined
      return {
        accountId: user.id,
        claims: async () => ({
          sub: user.id,
          email: user.email,
          email_verified: user.emailVerified,
          name: user.displayName,
        }),
      }
    },
    loadExistingGrant: async (ctx) => {
      const { client, session, provider } = ctx.oidc
      const accountId = session?.accountId
      if (!client || !accountId) return undefined

      const existingId = ctx.oidc.result?.consent?.grantId ?? session.grantIdFor(client.clientId)
      if (existingId) return provider.Grant.find(existingId)

      const grant = new provider.Grant({ accountId, clientId: client.clientId })
      grant.addOIDCScope(String(ctx.oidc.params?.scope ?? 'openid'))
      await grant.save()
      return grant
    },
    ttl: {
      Session: 14 * DAY,
      Interaction: HOUR,
      AuthorizationCode: MINUTE,
      AccessToken: HOUR,
      IdToken: HOUR,
      Grant: 14 * DAY,
    },
    jwks,
  }

  const provider = new Provider(config.issuer, configuration)
  provider.proxy = true
  return provider
}

import type { Express } from 'express'
import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createUser } from '../src/accounts/accounts.ts'
import { createApp } from '../src/app.ts'
import { createProvider } from '../src/oidc/provider.ts'
import { resetDb, testDb } from './helpers/db.ts'
import { testConfig } from './helpers/env.ts'
import {
  completeLogin,
  DEMO,
  exchangeCode,
  followToCallback,
  HOST,
  ISSUER,
  REDIRECT_URI,
  requestAuthorization,
  startAuthorization,
  submitLogin,
  type TestAgent,
} from './helpers/flow.ts'
import { testJwks } from './helpers/keys.ts'

const db = testDb()
const DAY_MS = 24 * 60 * 60 * 1000

let app: Express
let agent: TestAgent
let userId: string

beforeEach(async () => {
  await resetDb(db)
  userId = (await createUser(db, DEMO)).id
  const config = testConfig()
  const provider = createProvider({ config, db, jwks: await testJwks() })
  app = createApp({ config, db, provider })
  agent = request.agent(app)
})

afterAll(async () => {
  await db.$disconnect()
})

async function loginAndGetTokens() {
  const { interactionId, verifier } = await startAuthorization(agent)
  const { code } = await completeLogin(agent, interactionId)
  const tokens = await exchangeCode(app, code, verifier)
  expect(tokens.status).toBe(200)
  return tokens.body
}

function decodeJwtPayload(token: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'))
}

async function sessionCookieAfterLogin(rememberMe: boolean): Promise<string> {
  const { interactionId } = await startAuthorization(agent)
  const login = await submitLogin(agent, interactionId, { ...DEMO, rememberMe })
  const resumeUrl = new URL(login.body.redirectTo)
  const response = await agent.get(resumeUrl.pathname + resumeUrl.search).set('Host', HOST)
  const cookies = (response.headers['set-cookie'] as unknown as string[] | undefined) ?? []
  const session = cookies.find((cookie) => cookie.startsWith('_session='))
  if (!session) throw new Error('No session cookie was set')
  return session
}

describe('authorization code flow', () => {
  it('完整的授權碼流程可以換到 token', async () => {
    const { interactionId, verifier, state } = await startAuthorization(agent)
    const login = await submitLogin(agent, interactionId)
    expect(login.status).toBe(200)

    const callback = await followToCallback(agent, login.body.redirectTo)
    expect(callback.origin + callback.pathname).toBe(REDIRECT_URI)
    expect(callback.searchParams.get('state')).toBe(state)
    const code = callback.searchParams.get('code')
    expect(code).toBeTruthy()

    const tokens = await exchangeCode(app, code as string, verifier)
    expect(tokens.status).toBe(200)
    expect(tokens.body.access_token).toEqual(expect.any(String))
    expect(tokens.body.id_token).toEqual(expect.any(String))
    expect(tokens.body.token_type).toBe('Bearer')
    expect(tokens.body).not.toHaveProperty('refresh_token')
  })

  it('ID token 的內容符合標準預設', async () => {
    const tokens = await loginAndGetTokens()

    const claims = decodeJwtPayload(tokens.id_token as string)

    expect(claims.iss).toBe(ISSUER)
    expect(claims.aud).toBe('dev-client')
    expect(claims.sub).toBe(userId)
    expect(claims).not.toHaveProperty('email')
  })

  it('userinfo 回傳使用者資料', async () => {
    const tokens = await loginAndGetTokens()

    const response = await request(app)
      .get('/oidc/me')
      .set('Host', HOST)
      .set('Authorization', `Bearer ${tokens.access_token}`)

    expect(response.status).toBe(200)
    expect(response.body).toMatchObject({ sub: userId, email: 'demo@star.dev', email_verified: false, name: 'Demo' })
  })

  it('verifier 不對時換不到 token', async () => {
    const { interactionId } = await startAuthorization(agent)
    const { code } = await completeLogin(agent, interactionId)

    const response = await exchangeCode(app, code, 'x'.repeat(43))

    expect(response.status).toBe(400)
    expect(response.body.error).toBe('invalid_grant')
  })

  it('沒給 verifier 時換不到 token', async () => {
    const { interactionId, verifier } = await startAuthorization(agent)
    const { code } = await completeLogin(agent, interactionId)

    const response = await exchangeCode(app, code, verifier, { withVerifier: false })

    expect(response.status).toBe(400)
  })

  it('client 密鑰不對時換不到 token', async () => {
    const { interactionId, verifier } = await startAuthorization(agent)
    const { code } = await completeLogin(agent, interactionId)

    const response = await exchangeCode(app, code, verifier, { clientSecret: 'wrong-secret' })

    expect(response.status).toBe(401)
    expect(response.body.error).toBe('invalid_client')
  })

  it('code 只能用一次', async () => {
    const { interactionId, verifier } = await startAuthorization(agent)
    const { code } = await completeLogin(agent, interactionId)

    const first = await exchangeCode(app, code, verifier)
    const second = await exchangeCode(app, code, verifier)

    expect(first.status).toBe(200)
    expect(second.status).toBe(400)
  })

  it('已登入時再次授權不用再登入', async () => {
    const first = await startAuthorization(agent)
    await completeLogin(agent, first.interactionId)

    const { response, state } = await requestAuthorization(agent)

    expect(response.status).toBe(303)
    expect(response.headers.location).not.toMatch(/^\/login/)
    const callback = await followToCallback(agent, response.headers.location)
    expect(callback.origin + callback.pathname).toBe(REDIRECT_URI)
    expect(callback.searchParams.get('code')).toBeTruthy()
    expect(callback.searchParams.get('state')).toBe(state)
  })

  it('勾選記住我時 session cookie 有效期為 14 天', async () => {
    const cookie = await sessionCookieAfterLogin(true)

    const maxAge = /max-age=(\d+)/i.exec(cookie)
    const expires = /expires=([^;]+)/i.exec(cookie)
    const lifetimeMs = maxAge ? Number(maxAge[1]) * 1000 : new Date(expires?.[1] ?? NaN).getTime() - Date.now()
    expect(Math.abs(lifetimeMs - 14 * DAY_MS)).toBeLessThan(60_000)
  })

  it('不勾記住我時 session cookie 關閉瀏覽器即失效', async () => {
    const cookie = await sessionCookieAfterLogin(false)

    expect(cookie).not.toMatch(/max-age=/i)
    expect(cookie).not.toMatch(/expires=/i)
  })

  it('從 IdP 登出後需要重新登入', async () => {
    const first = await startAuthorization(agent)
    await completeLogin(agent, first.interactionId)

    const logoutPage = await agent.get('/oidc/session/end').set('Host', HOST)
    expect(logoutPage.status).toBe(200)
    const xsrf = /name="xsrf" value="([^"]+)"/.exec(logoutPage.text)?.[1]
    expect(xsrf).toBeTruthy()
    const confirm = await agent
      .post('/oidc/session/end/confirm')
      .set('Host', HOST)
      .type('form')
      .send({ xsrf: xsrf as string, logout: 'yes' })
    expect(confirm.status).toBe(303)

    const { response } = await requestAuthorization(agent)

    expect(response.status).toBe(303)
    expect(response.headers.location).toMatch(/^\/login\?interaction=[\w-]+$/)
  })

  it('session 與互動都存在資料庫裡', async () => {
    const { interactionId } = await startAuthorization(agent)
    expect(await db.oidcPayload.count({ where: { type: 'Interaction', id: interactionId } })).toBe(1)

    await completeLogin(agent, interactionId)

    expect(await db.oidcPayload.count({ where: { type: 'Session' } })).toBeGreaterThan(0)
    expect(await db.oidcPayload.count({ where: { type: 'Grant' } })).toBeGreaterThan(0)
  })
})

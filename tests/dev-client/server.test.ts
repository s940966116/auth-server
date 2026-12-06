import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Express } from 'express'
import request from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createDevClient } from '../../dev-client/server.ts'
import { createUser } from '../../src/accounts/accounts.ts'
import { createApp } from '../../src/app.ts'
import { createProvider } from '../../src/oidc/provider.ts'
import { resetDb, testDb } from '../helpers/db.ts'
import { testConfig } from '../helpers/env.ts'
import { DEMO, type TestAgent } from '../helpers/flow.ts'
import { testJwks } from '../helpers/keys.ts'

const db = testDb()
const BASE_URL = 'http://localhost:4000'
const CLIENT_SECRET = testConfig().devClientSecret
const MAX_REDIRECTS = 10

let server: Server
let idpOrigin: string
let issuer: string
let devClient: Express
let browser: TestAgent
let idpBrowser: TestAgent

function listen(target: Server): Promise<number> {
  return new Promise((resolve) => {
    target.listen(0, () => resolve((target.address() as AddressInfo).port))
  })
}

async function closedPort(): Promise<number> {
  const probe = createServer()
  const port = await listen(probe)
  await new Promise((resolve) => probe.close(resolve))
  return port
}

beforeAll(async () => {
  server = createServer()
  const port = await listen(server)
  idpOrigin = `http://localhost:${port}`
  issuer = `${idpOrigin}/oidc`
  const config = testConfig({ issuer })
  const provider = createProvider({ config, db, jwks: await testJwks() })
  server.on('request', createApp({ config, db, provider }))
})

afterAll(async () => {
  server.closeAllConnections()
  await new Promise((resolve) => server.close(resolve))
  await db.$disconnect()
})

beforeEach(async () => {
  await resetDb(db)
  await createUser(db, DEMO)
  devClient = createDevClient({ issuer, clientSecret: CLIENT_SECRET, baseUrl: BASE_URL })
  browser = request.agent(devClient)
  idpBrowser = request.agent(idpOrigin)
})

function idpPath(location: string): string {
  const url = new URL(location, idpOrigin)
  if (url.origin !== idpOrigin) throw new Error(`Unexpected redirect to ${url.origin}`)
  return url.pathname + url.search
}

async function loginThroughDevClient(credentials: { email: string; password: string } = DEMO): Promise<void> {
  const start = await browser.get('/login')
  expect(start.status).toBe(302)

  const authorize = await idpBrowser.get(idpPath(start.headers.location))
  const interactionId = /^\/login\?interaction=([\w-]+)$/.exec(authorize.headers.location ?? '')?.[1]
  if (!interactionId) throw new Error(`Expected redirect to login, got ${authorize.headers.location}`)

  const login = await idpBrowser.post(`/api/interaction/${interactionId}/login`).send(credentials)
  expect(login.status).toBe(200)

  let location: string = login.body.redirectTo
  for (let hop = 0; !location.startsWith(`${BASE_URL}/callback?`); hop++) {
    if (hop >= MAX_REDIRECTS) throw new Error('Too many redirects')
    const response = await idpBrowser.get(idpPath(location))
    if (!response.headers.location) throw new Error(`Redirect chain stopped with ${response.status}`)
    location = response.headers.location
  }

  const callbackUrl = new URL(location)
  const callback = await browser.get(callbackUrl.pathname + callbackUrl.search)
  expect(callback.status).toBe(302)
  expect(callback.headers.location).toBe('/')
}

describe('dev client', () => {
  it('未登入時首頁顯示登入連結', async () => {
    const response = await browser.get('/')

    expect(response.status).toBe(200)
    expect(response.text).toContain('尚未登入')
    expect(response.text).toContain('href="/login"')
  })

  it('/login 導到授權端點並帶 PKCE', async () => {
    const response = await browser.get('/login')

    expect(response.status).toBe(302)
    const location = new URL(response.headers.location)
    expect(location.origin + location.pathname).toBe(`${issuer}/auth`)
    const params = location.searchParams
    expect(params.get('code_challenge')).toBeTruthy()
    expect(params.get('code_challenge_method')).toBe('S256')
    expect(params.get('state')).toBeTruthy()
    expect(params.get('nonce')).toBeTruthy()
    expect(params.get('scope')).toBe('openid email profile')
    expect(params.get('client_id')).toBe('dev-client')
    expect(params.get('redirect_uri')).toBe(`${BASE_URL}/callback`)
  })

  it('callback 的 state 不符時拒絕', async () => {
    await browser.get('/login')

    const response = await browser.get('/callback?code=x&state=wrong')

    expect(response.status).toBe(400)
  })

  it('走完流程後首頁顯示使用者資料', async () => {
    await loginThroughDevClient()

    const response = await browser.get('/')

    expect(response.status).toBe(200)
    expect(response.text).toContain('demo@star.dev')
    expect(response.text).toContain('Demo')
    expect(response.text).not.toContain('尚未登入')
  })

  it('只登出這個 app 後回到未登入', async () => {
    await loginThroughDevClient()

    const logout = await browser.post('/logout-local')
    expect(logout.status).toBe(302)
    expect(logout.headers.location).toBe('/')

    const response = await browser.get('/')
    expect(response.text).toContain('尚未登入')
  })

  it('完全登出會導到 IdP 的登出端點', async () => {
    await loginThroughDevClient()

    const logout = await browser.post('/logout')

    expect(logout.status).toBe(302)
    const location = new URL(logout.headers.location)
    expect(location.origin + location.pathname).toBe(`${issuer}/session/end`)
    expect(location.searchParams.get('id_token_hint')).toBeTruthy()
    expect(location.searchParams.get('post_logout_redirect_uri')).toBe(`${BASE_URL}/`)
    const home = await browser.get('/')
    expect(home.text).toContain('尚未登入')
  })

  it('使用者資料會做 HTML 跳脫', async () => {
    const evil = { email: 'evil@star.dev', password: 'Password123!', displayName: '<b>x</b>' }
    await createUser(db, evil)
    await loginThroughDevClient(evil)

    const response = await browser.get('/')

    expect(response.text).toContain('evil@star.dev')
    expect(response.text).not.toContain('<b>x</b>')
    expect(response.text).toContain('&lt;b&gt;x&lt;/b&gt;')
  })

  it('IdP 沒啟動時 /login 顯示錯誤頁', { timeout: 15_000 }, async () => {
    const down = createDevClient({
      issuer: `http://127.0.0.1:${await closedPort()}/oidc`,
      clientSecret: CLIENT_SECRET,
      baseUrl: BASE_URL,
    })

    const response = await request(down).get('/login')

    expect(response.status).toBe(502)
    expect(response.text).toContain('無法連線到 auth-server')
  })
})

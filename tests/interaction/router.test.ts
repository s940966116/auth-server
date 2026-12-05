import { inspect } from 'node:util'
import type { Express } from 'express'
import type { Store } from 'express-rate-limit'
import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createUser } from '../../src/accounts/accounts.ts'
import { createApp } from '../../src/app.ts'
import type { Config } from '../../src/config.ts'
import type { Db } from '../../src/db.ts'
import { createProvider } from '../../src/oidc/provider.ts'
import { resetDb, testDb } from '../helpers/db.ts'
import { testConfig } from '../helpers/env.ts'
import { DEMO, followToCallback, HOST, startAuthorization, submitLogin, type TestAgent } from '../helpers/flow.ts'
import { testJwks } from '../helpers/keys.ts'

const db = testDb()
const INVALID_CREDENTIALS = { error: 'INVALID_CREDENTIALS' }
const NOT_FOUND = { error: 'INTERACTION_NOT_FOUND' }
const INVALID_REQUEST = { error: 'INVALID_REQUEST' }

async function buildApp(
  overrides: Partial<Config> = {},
  options: { appDb?: Db; rateLimitStore?: Store } = {},
): Promise<Express> {
  const config = testConfig(overrides)
  const provider = createProvider({ config, db, jwks: await testJwks() })
  return createApp({ config, db: options.appDb ?? db, provider, rateLimitStore: options.rateLimitStore })
}

let app: Express
let agent: TestAgent

beforeEach(async () => {
  await resetDb(db)
  await createUser(db, DEMO)
  app = await buildApp()
  agent = request.agent(app)
})

afterAll(async () => {
  await db.$disconnect()
})

function getInteraction(client: TestAgent, id: string) {
  return client.get(`/api/interaction/${id}`).set('Host', HOST)
}

function postRaw(client: TestAgent, id: string) {
  return client.post(`/api/interaction/${id}/login`).set('Host', HOST)
}

async function failedCount(): Promise<number> {
  const user = await db.user.findUniqueOrThrow({ where: { email: DEMO.email } })
  return user.failedCount
}

describe('interaction router', () => {
  it('取得互動資訊回傳 client 顯示名稱', async () => {
    const { interactionId } = await startAuthorization(agent)

    const response = await getInteraction(agent, interactionId)

    expect(response.status).toBe(200)
    expect(response.body).toEqual({ clientName: 'Dev Client' })
  })

  it('互動不存在回 404', async () => {
    const response = await getInteraction(agent, 'nope')

    expect(response.status).toBe(404)
    expect(response.body).toEqual(NOT_FOUND)
  })

  it('沒有互動 cookie 回 404', async () => {
    const { interactionId } = await startAuthorization(agent)

    const response = await getInteraction(request.agent(app), interactionId)

    expect(response.status).toBe(404)
    expect(response.body).toEqual(NOT_FOUND)
  })

  it('網址的 id 與 cookie 的互動不同回 404', async () => {
    const { interactionId } = await startAuthorization(agent)
    const other = await startAuthorization(request.agent(app))
    expect(other.interactionId).not.toBe(interactionId)

    const response = await getInteraction(agent, other.interactionId)

    expect(response.status).toBe(404)
    expect(response.body).toEqual(NOT_FOUND)
  })

  it('正確帳密回傳下一步網址', async () => {
    const { interactionId } = await startAuthorization(agent)

    const response = await submitLogin(agent, interactionId)

    expect(response.status).toBe(200)
    expect(response.body.redirectTo).toMatch(/^http:\/\/localhost:5173\/oidc\/auth\//)
  })

  it('密碼錯誤回 401', async () => {
    const { interactionId } = await startAuthorization(agent)

    const response = await submitLogin(agent, interactionId, { email: DEMO.email, password: 'wrong-password' })

    expect(response.status).toBe(401)
    expect(response.body).toEqual(INVALID_CREDENTIALS)
  })

  it('帳號不存在回同樣的 401', async () => {
    const { interactionId } = await startAuthorization(agent)

    const response = await submitLogin(agent, interactionId, { email: 'nobody@star.dev', password: DEMO.password })

    expect(response.status).toBe(401)
    expect(response.body).toEqual(INVALID_CREDENTIALS)
  })

  it('帳號被鎖回同樣的 401', async () => {
    const { interactionId } = await startAuthorization(agent)
    for (let i = 0; i < 5; i++) {
      await submitLogin(agent, interactionId, { email: DEMO.email, password: 'wrong-password' })
    }

    const response = await submitLogin(agent, interactionId, DEMO)

    expect(response.status).toBe(401)
    expect(response.body).toEqual(INVALID_CREDENTIALS)
  })

  it('Email 前後空白與大小寫不影響登入', async () => {
    const { interactionId } = await startAuthorization(agent)

    const response = await submitLogin(agent, interactionId, { email: '  Demo@Star.dev ', password: DEMO.password })

    expect(response.status).toBe(200)
  })

  it('密碼不會被去空白', async () => {
    const { interactionId } = await startAuthorization(agent)

    const response = await submitLogin(agent, interactionId, { email: DEMO.email, password: `${DEMO.password} ` })

    expect(response.status).toBe(401)
  })

  it('缺少欄位回 400', async () => {
    const { interactionId } = await startAuthorization(agent)

    const response = await postRaw(agent, interactionId).send({ email: DEMO.email })

    expect(response.status).toBe(400)
    expect(response.body).toEqual(INVALID_REQUEST)
  })

  it('型別不對回 400', async () => {
    const { interactionId } = await startAuthorization(agent)

    const response = await postRaw(agent, interactionId).send({ email: DEMO.email, password: 123 })

    expect(response.status).toBe(400)
    expect(response.body).toEqual(INVALID_REQUEST)
  })

  it('不是 JSON 回 400', async () => {
    const { interactionId } = await startAuthorization(agent)

    const response = await postRaw(agent, interactionId)
      .set('Content-Type', 'text/plain')
      .send(JSON.stringify({ email: DEMO.email, password: DEMO.password }))

    expect(response.status).toBe(400)
    expect(response.body).toEqual(INVALID_REQUEST)
  })

  it('JSON 格式錯誤回 400 而不是 500', async () => {
    const { interactionId } = await startAuthorization(agent)

    const response = await postRaw(agent, interactionId).set('Content-Type', 'application/json').send('{bad')

    expect(response.status).toBe(400)
    expect(response.body).toEqual(INVALID_REQUEST)
    expect(response.text).not.toContain('SyntaxError')
    expect(response.text).not.toMatch(/\bat\s.+:\d+:\d+/)
  })

  it('內容超過 10 KB 回 400', async () => {
    const { interactionId } = await startAuthorization(agent)

    const response = await postRaw(agent, interactionId).send({ email: DEMO.email, password: 'x'.repeat(11 * 1024) })

    expect(response.status).toBe(400)
    expect(response.body).toEqual(INVALID_REQUEST)
  })

  it('超長密碼回 400 且不進雜湊', async () => {
    const { interactionId } = await startAuthorization(agent)

    const response = await submitLogin(agent, interactionId, { email: DEMO.email, password: 'x'.repeat(2000) })

    expect(response.status).toBe(400)
    expect(response.body).toEqual(INVALID_REQUEST)
    expect(await failedCount()).toBe(0)
  })

  it('超過頻率限制回 429', async () => {
    app = await buildApp({ loginRateLimitPerMinute: 3 })
    agent = request.agent(app)
    const { interactionId } = await startAuthorization(agent)

    const statuses: number[] = []
    let last
    for (let i = 0; i < 4; i++) {
      last = await submitLogin(agent, interactionId, { email: DEMO.email, password: 'wrong-password' })
      statuses.push(last.status)
    }

    expect(statuses).toEqual([401, 401, 401, 429])
    expect(last?.body).toEqual({ error: 'RATE_LIMITED' })
  })

  it('取得互動資訊不受頻率限制', async () => {
    app = await buildApp({ loginRateLimitPerMinute: 3 })
    agent = request.agent(app)
    const { interactionId } = await startAuthorization(agent)

    const statuses: number[] = []
    for (let i = 0; i < 10; i++) {
      statuses.push((await getInteraction(agent, interactionId)).status)
    }

    expect(statuses).toEqual(Array(10).fill(200))
  })

  it('頻率限制的儲存方式可以替換', async () => {
    const store: Store = {
      increment: vi.fn(async () => ({ totalHits: 1000, resetTime: new Date(Date.now() + 60_000) })),
      decrement: vi.fn(),
      resetKey: vi.fn(),
    }
    app = await buildApp({}, { rateLimitStore: store })
    agent = request.agent(app)
    const { interactionId } = await startAuthorization(agent)

    const response = await submitLogin(agent, interactionId)

    expect(response.status).toBe(429)
    expect(store.increment).toHaveBeenCalled()
  })

  it('已完成的互動再送一次回 404', async () => {
    const { interactionId } = await startAuthorization(agent)
    const first = await submitLogin(agent, interactionId)
    await followToCallback(agent, first.body.redirectTo)

    const response = await submitLogin(agent, interactionId)

    expect(response.status).toBe(404)
    expect(response.body).toEqual(NOT_FOUND)
  })

  it('回應不洩漏密碼', async () => {
    const { interactionId } = await startAuthorization(agent)
    const password = 'Leaky-Secret-Password-42'

    const responses = [
      await submitLogin(agent, interactionId, { email: DEMO.email, password }),
      await submitLogin(agent, 'nope', { email: DEMO.email, password }),
      await postRaw(agent, interactionId).send({ email: 42, password }),
      await postRaw(agent, interactionId).set('Content-Type', 'application/json').send(`{"password":"${password}"`),
    ]

    for (const response of responses) {
      expect(response.status).toBeGreaterThanOrEqual(400)
      expect(response.text).not.toContain(password)
    }
  })

  it('/api/start 導到預設 app', async () => {
    const response = await request(app).get('/api/start')

    expect(response.status).toBe(302)
    expect(response.headers.location).toBe('http://localhost:4000/login')
  })

  it('未預期的錯誤回固定格式的 500', async () => {
    const message = 'database exploded with secret detail'
    const brokenDb = new Proxy(db, {
      get(target, property, receiver) {
        if (property === 'user') return { findUnique: () => Promise.reject(new Error(message)) }
        return Reflect.get(target, property, receiver)
      },
    })
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    app = await buildApp({}, { appDb: brokenDb })
    agent = request.agent(app)
    const { interactionId } = await startAuthorization(agent)

    const response = await submitLogin(agent, interactionId)

    expect(response.status).toBe(500)
    expect(response.body).toEqual({ error: 'INTERNAL_ERROR' })
    expect(response.text).not.toContain(message)
    expect(logged).toHaveBeenCalledTimes(1)
    expect(inspect(logged.mock.calls)).not.toContain(DEMO.password)
    logged.mockRestore()
  })
})

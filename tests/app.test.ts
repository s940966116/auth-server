import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApp } from '../src/app.ts'
import { createProvider } from '../src/oidc/provider.ts'
import { testDb } from './helpers/db.ts'
import { testConfig } from './helpers/env.ts'
import { testJwks } from './helpers/keys.ts'

const db = testDb()
let app: ReturnType<typeof createApp>

beforeAll(async () => {
  const config = testConfig()
  const provider = createProvider({ config, db, jwks: await testJwks() })
  app = createApp({ config, db, provider })
})

afterAll(async () => {
  await db.$disconnect()
})

describe('app', () => {
  it('健康檢查回報資料庫正常', async () => {
    const response = await request(app).get('/api/health')

    expect(response.status).toBe(200)
    expect(response.body).toEqual({ status: 'ok' })
  })

  it('回應帶有安全標頭', async () => {
    const response = await request(app).get('/api/health')

    expect(response.headers['x-content-type-options']).toBe('nosniff')
    expect(response.headers['x-powered-by']).toBeUndefined()
  })

  it('未知的 API 路徑回 JSON 404', async () => {
    const response = await request(app).get('/api/nope')

    expect(response.status).toBe(404)
    expect(response.body).toEqual({ error: 'NOT_FOUND' })
    expect(response.headers['content-type']).toMatch(/application\/json/)
  })
})

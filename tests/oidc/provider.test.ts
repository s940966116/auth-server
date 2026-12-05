import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApp } from '../../src/app.ts'
import { createProvider } from '../../src/oidc/provider.ts'
import { testDb } from '../helpers/db.ts'
import { testConfig } from '../helpers/env.ts'
import { testJwks } from '../helpers/keys.ts'
import { createPkcePair } from '../helpers/pkce.ts'

const ISSUER = 'http://localhost:5173/oidc'
const REDIRECT_URI = 'http://localhost:4000/callback'
const db = testDb()
const config = testConfig()

let app: ReturnType<typeof createApp>

beforeAll(async () => {
  const provider = createProvider({ config, db, jwks: await testJwks() })
  app = createApp({ config, db, provider })
})

afterAll(async () => {
  await db.$disconnect()
})

function get(path: string) {
  return request(app).get(path).set('Host', 'localhost:5173')
}

function authParams(overrides: Record<string, string | undefined> = {}): string {
  const { challenge } = createPkcePair()
  const params: Record<string, string | undefined> = {
    client_id: 'dev-client',
    response_type: 'code',
    scope: 'openid email profile',
    redirect_uri: REDIRECT_URI,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state: 'abc',
    ...overrides,
  }
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) search.set(key, value)
  }
  return search.toString()
}

describe('provider', () => {
  it('discovery 文件的端點都在 issuer 底下', async () => {
    const response = await get('/oidc/.well-known/openid-configuration')

    expect(response.status).toBe(200)
    expect(response.body.issuer).toBe(ISSUER)
    for (const key of ['authorization_endpoint', 'token_endpoint', 'userinfo_endpoint', 'jwks_uri', 'end_session_endpoint']) {
      expect(response.body[key]).toMatch(new RegExp(`^${ISSUER}/`))
    }
  })

  it('只支援授權碼流程', async () => {
    const response = await get('/oidc/.well-known/openid-configuration')

    expect(response.body.response_types_supported).toEqual(['code'])
    expect(response.body.grant_types_supported).toContain('authorization_code')
    expect(response.body.grant_types_supported).not.toContain('implicit')
  })

  it('PKCE 只支援 S256', async () => {
    const response = await get('/oidc/.well-known/openid-configuration')

    expect(response.body.code_challenge_methods_supported).toEqual(['S256'])
  })

  it('公開金鑰端點不洩漏私鑰', async () => {
    const response = await get('/oidc/jwks')

    expect(response.status).toBe(200)
    expect(response.body.keys.length).toBeGreaterThan(0)
    for (const key of response.body.keys) {
      expect(key).not.toHaveProperty('d')
      expect(key).not.toHaveProperty('p')
      expect(key).not.toHaveProperty('q')
    }
  })

  it('帶 PKCE 的授權請求被導到登入畫面', async () => {
    const response = await get(`/oidc/auth?${authParams()}`)

    expect(response.status).toBe(303)
    expect(response.headers.location).toMatch(/^\/login\?interaction=[\w-]+$/)
    const cookies = (response.headers['set-cookie'] as unknown as string[]) ?? []
    const interactionCookie = cookies.find((cookie) => cookie.startsWith('_interaction='))
    expect(interactionCookie).toBeDefined()
    expect(interactionCookie).toMatch(/path=\/(;|$)/i)
  })

  it('不帶 PKCE 的授權請求被拒絕', async () => {
    const response = await get(`/oidc/auth?${authParams({ code_challenge: undefined, code_challenge_method: undefined })}`)

    expect(response.status).toBe(303)
    const location = new URL(response.headers.location, ISSUER)
    expect(location.origin + location.pathname).toBe(REDIRECT_URI)
    expect(location.searchParams.get('error')).toBe('invalid_request')
    const cookies = (response.headers['set-cookie'] as unknown as string[] | undefined) ?? []
    expect(cookies.some((cookie) => cookie.startsWith('_interaction='))).toBe(false)
  })

  it('未註冊的 redirect_uri 不會被導過去', async () => {
    const response = await get(`/oidc/auth?${authParams({ redirect_uri: 'http://evil.example/cb' })}`)

    expect(response.status).toBe(400)
    expect(response.headers.location ?? '').not.toContain('evil.example')
  })

  it('未知的 client 被拒絕', async () => {
    const response = await get(`/oidc/auth?${authParams({ client_id: 'nope' })}`)

    expect(response.status).toBe(400)
  })

  it('內建的開發用互動頁已關閉', async () => {
    const response = await get('/oidc/interaction/abc')

    expect(response.status).toBe(404)
  })
})

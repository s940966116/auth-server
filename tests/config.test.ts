import { describe, expect, it } from 'vitest'
import { loadConfig } from '../src/config.ts'

const validEnv = {
  NODE_ENV: 'production',
  PORT: '4321',
  ISSUER: 'http://localhost:5173/oidc',
  DATABASE_URL: 'postgresql://star:star@localhost:5432/star_auth',
  COOKIE_KEYS: 'a'.repeat(32) + ',' + 'b'.repeat(40),
  JWKS_FILE: '.keys/jwks.json',
  DEV_CLIENT_SECRET: 'dev-client-secret',
  LOGIN_RATE_LIMIT_PER_MINUTE: '20',
}

describe('loadConfig', () => {
  it('完整的環境變數可以載入', () => {
    const config = loadConfig(validEnv)

    expect(config).toEqual({
      nodeEnv: 'production',
      port: 4321,
      issuer: 'http://localhost:5173/oidc',
      databaseUrl: 'postgresql://star:star@localhost:5432/star_auth',
      cookieKeys: ['a'.repeat(32), 'b'.repeat(40)],
      jwksFile: '.keys/jwks.json',
      devClientSecret: 'dev-client-secret',
      loginRateLimitPerMinute: 20,
    })
  })

  it('缺少必要變數時丟錯並指出名稱', () => {
    const { DATABASE_URL: _, ...env } = validEnv

    expect(() => loadConfig(env)).toThrow(/DATABASE_URL/)
  })

  it('cookie 金鑰太短時丟錯', () => {
    expect(() => loadConfig({ ...validEnv, COOKIE_KEYS: 'short' })).toThrow(/COOKIE_KEYS/)
  })

  it('錯誤訊息不包含變數的值', () => {
    let message = ''
    try {
      loadConfig({ ...validEnv, COOKIE_KEYS: 'short-secret-value' })
    } catch (error) {
      message = (error as Error).message
    }

    expect(message).toContain('COOKIE_KEYS')
    expect(message).not.toContain('short-secret-value')
  })

  it('issuer 不是合法網址時丟錯', () => {
    expect(() => loadConfig({ ...validEnv, ISSUER: 'not-a-url' })).toThrow(/ISSUER/)
  })

  it('頻率限制有預設值', () => {
    const { LOGIN_RATE_LIMIT_PER_MINUTE: _, ...env } = validEnv

    expect(loadConfig(env).loginRateLimitPerMinute).toBe(10)
  })
})

import type { Config } from '../../src/config.ts'

export const TEST_DATABASE_URL = 'postgresql://star:star@localhost:5432/star_auth_test'

export function testConfig(overrides: Partial<Config> = {}): Config {
  return {
    nodeEnv: 'test',
    port: 0,
    issuer: 'http://localhost:5173/oidc',
    databaseUrl: TEST_DATABASE_URL,
    cookieKeys: ['test-cookie-key-0123456789abcdefghijklmnop'],
    jwksFile: '.keys/jwks.test.json',
    devClientSecret: 'test-dev-client-secret',
    loginRateLimitPerMinute: 10,
    ...overrides,
  }
}

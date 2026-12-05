import { generateKeyPair } from 'node:crypto'
import { promisify } from 'node:util'

export type Jwks = { keys: object[] }

let cached: Promise<Jwks> | undefined

async function generateJwks(): Promise<Jwks> {
  const { privateKey } = await promisify(generateKeyPair)('rsa', { modulusLength: 2048 })
  const jwk = privateKey.export({ format: 'jwk' })
  return { keys: [{ ...jwk, alg: 'RS256', use: 'sig', kid: 'test-key' }] }
}

export function testJwks(): Promise<Jwks> {
  cached ??= generateJwks()
  return cached
}

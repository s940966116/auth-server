import { generateKeyPairSync, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

const KEYS_FILE = process.env.JWKS_FILE ?? '.keys/jwks.json'

function main(): number {
  const force = process.argv.slice(2).includes('--force')
  if (existsSync(KEYS_FILE) && !force) {
    console.error(`${KEYS_FILE} already exists. Re-run with --force to overwrite it.`)
    return 1
  }

  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const jwk = privateKey.export({ format: 'jwk' })
  const kid = randomBytes(8).toString('hex')
  const jwks = { keys: [{ ...jwk, alg: 'RS256', use: 'sig', kid }] }

  mkdirSync(dirname(KEYS_FILE), { recursive: true })
  writeFileSync(KEYS_FILE, JSON.stringify(jwks, null, 2), { mode: 0o600 })

  console.log(`Wrote ${KEYS_FILE}`)
  console.log(`COOKIE_KEYS=${randomBytes(32).toString('base64url')}`)
  return 0
}

process.exitCode = main()

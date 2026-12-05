import { randomBytes } from 'node:crypto'
import type { Express } from 'express'
import request from 'supertest'
import { testConfig } from './env.ts'
import { createPkcePair } from './pkce.ts'

export type TestAgent = ReturnType<typeof request.agent>

export const HOST = 'localhost:5173'
export const ISSUER = 'http://localhost:5173/oidc'
export const REDIRECT_URI = 'http://localhost:4000/callback'
export const DEMO = { email: 'demo@star.dev', password: 'Password123!', displayName: 'Demo' }

const MAX_REDIRECTS = 10

function pathOf(location: string): string {
  const url = new URL(location, ISSUER)
  if (url.host !== HOST) throw new Error(`Unexpected redirect host: ${url.host}`)
  return url.pathname + url.search
}

function isCallback(location: string): boolean {
  return location.startsWith(`${REDIRECT_URI}?`)
}

export async function startAuthorization(
  agent: TestAgent,
  options: { withPkce?: boolean } = {},
): Promise<{ interactionId: string; verifier: string; state: string }> {
  const { response, verifier, state } = await requestAuthorization(agent, options)
  const match = /^\/login\?interaction=([\w-]+)$/.exec(response.headers.location ?? '')
  if (response.status !== 303 || !match) {
    throw new Error(`Expected redirect to login, got ${response.status} ${response.headers.location}`)
  }
  return { interactionId: match[1], verifier, state }
}

export async function requestAuthorization(agent: TestAgent, { withPkce = true }: { withPkce?: boolean } = {}) {
  const { verifier, challenge } = createPkcePair()
  const state = randomBytes(8).toString('hex')
  const params = new URLSearchParams({
    client_id: 'dev-client',
    response_type: 'code',
    scope: 'openid email profile',
    redirect_uri: REDIRECT_URI,
    state,
  })
  if (withPkce) {
    params.set('code_challenge', challenge)
    params.set('code_challenge_method', 'S256')
  }
  const response = await agent.get(`/oidc/auth?${params}`).set('Host', HOST)
  return { response, verifier: withPkce ? verifier : '', state }
}

export async function followToCallback(agent: TestAgent, location: string): Promise<URL> {
  let current = location
  for (let hop = 0; hop < MAX_REDIRECTS; hop++) {
    if (isCallback(current)) return new URL(current)
    const response = await agent.get(pathOf(current)).set('Host', HOST)
    if (response.status < 300 || response.status >= 400 || !response.headers.location) {
      throw new Error(`Redirect chain stopped at ${current} with ${response.status}`)
    }
    current = response.headers.location
  }
  throw new Error('Too many redirects')
}

export async function submitLogin(
  agent: TestAgent,
  interactionId: string,
  credentials: { email: string; password: string; rememberMe?: boolean } = DEMO,
) {
  const { email, password, rememberMe } = credentials
  return agent
    .post(`/api/interaction/${interactionId}/login`)
    .set('Host', HOST)
    .send(rememberMe === undefined ? { email, password } : { email, password, rememberMe })
}

export async function completeLogin(
  agent: TestAgent,
  interactionId: string,
  credentials: { email: string; password: string; rememberMe?: boolean } = DEMO,
): Promise<{ code: string }> {
  const response = await submitLogin(agent, interactionId, credentials)
  if (response.status !== 200) throw new Error(`Login failed with ${response.status}`)
  const callback = await followToCallback(agent, response.body.redirectTo)
  const code = callback.searchParams.get('code')
  if (!code) throw new Error('Callback has no code')
  return { code }
}

export async function exchangeCode(
  app: Express,
  code: string,
  verifier: string,
  options: { clientSecret?: string; withVerifier?: boolean } = {},
): Promise<{ status: number; body: Record<string, unknown> }> {
  const { clientSecret = testConfig().devClientSecret, withVerifier = true } = options
  const form: Record<string, string> = { grant_type: 'authorization_code', code, redirect_uri: REDIRECT_URI }
  if (withVerifier) form.code_verifier = verifier
  const response = await request(app)
    .post('/oidc/token')
    .set('Host', HOST)
    .auth('dev-client', clientSecret)
    .type('form')
    .send(form)
  return { status: response.status, body: response.body }
}

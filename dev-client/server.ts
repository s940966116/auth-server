import { randomBytes } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import express, { type Express, type Request, type Response } from 'express'
import * as oidc from 'openid-client'

export type DevClientOptions = { issuer: string; clientSecret: string; baseUrl: string }

type PendingLogin = { state: string; nonce: string; codeVerifier: string }

type SignedIn = {
  idToken: string
  idTokenClaims: Record<string, unknown>
  userInfo: Record<string, unknown>
}

type Session = { pending?: PendingLogin; signedIn?: SignedIn }

const CLIENT_ID = 'dev-client'
const SCOPE = 'openid email profile'
const SESSION_COOKIE = 'dev_client_sid'
const PORT = 4000

class IdpUnavailableError extends Error {}

export function createDevClient({ issuer, clientSecret, baseUrl }: DevClientOptions): Express {
  const sessions = new Map<string, Session>()
  const redirectUri = `${baseUrl}/callback`
  let configuration: Promise<oidc.Configuration> | undefined

  // openid-client 預設拒絕非 HTTPS 的 issuer；這是本機開發工具，才明確允許。
  function getConfiguration(): Promise<oidc.Configuration> {
    configuration ??= oidc
      .discovery(new URL(issuer), CLIENT_ID, undefined, oidc.ClientSecretBasic(clientSecret), {
        execute: [oidc.allowInsecureRequests],
      })
      .catch((error: unknown) => {
        configuration = undefined
        throw new IdpUnavailableError('discovery failed', { cause: error })
      })
    return configuration
  }

  function readSessionId(req: Request): string | undefined {
    const header = req.headers.cookie ?? ''
    for (const part of header.split(';')) {
      const [name, ...rest] = part.trim().split('=')
      if (name === SESSION_COOKIE) return rest.join('=')
    }
    return undefined
  }

  function getSession(req: Request, res: Response): Session {
    const existing = readSessionId(req)
    if (existing && sessions.has(existing)) return sessions.get(existing) as Session
    const id = randomBytes(24).toString('base64url')
    const session: Session = {}
    sessions.set(id, session)
    res.cookie(SESSION_COOKIE, id, { httpOnly: true, sameSite: 'lax', path: '/' })
    return session
  }

  function destroySession(req: Request, res: Response): void {
    const id = readSessionId(req)
    if (id) sessions.delete(id)
    res.clearCookie(SESSION_COOKIE, { path: '/' })
  }

  function sendError(res: Response, status: number, message: string): void {
    res.status(status).type('html').send(page('錯誤', `<p class="error">${escapeHtml(message)}</p><p><a href="/">回首頁</a></p>`))
  }

  function sendIdpUnavailable(res: Response): void {
    sendError(res, 502, `無法連線到 auth-server（${issuer}）。請確認 auth-server 已經啟動。`)
  }

  const app = express()
  app.disable('x-powered-by')

  app.get('/', (req, res) => {
    const signedIn = getSession(req, res).signedIn
    if (!signedIn) {
      res.type('html').send(page('Dev Client', '<p>尚未登入</p><p><a href="/login">登入</a></p>'))
      return
    }
    const name = String(signedIn.userInfo.name ?? signedIn.userInfo.email ?? signedIn.idTokenClaims.sub)
    res.type('html').send(
      page(
        'Dev Client',
        `<p>已登入：${escapeHtml(name)}</p>
<h2>ID token</h2>
${claimsTable(signedIn.idTokenClaims)}
<h2>Userinfo</h2>
${claimsTable(signedIn.userInfo)}
<form method="post" action="/logout-local"><button type="submit">只登出這個 app</button></form>
<form method="post" action="/logout"><button type="submit">完全登出</button></form>`,
      ),
    )
  })

  app.get('/login', async (req, res) => {
    let config: oidc.Configuration
    try {
      config = await getConfiguration()
    } catch {
      return sendIdpUnavailable(res)
    }
    const pending: PendingLogin = {
      state: oidc.randomState(),
      nonce: oidc.randomNonce(),
      codeVerifier: oidc.randomPKCECodeVerifier(),
    }
    getSession(req, res).pending = pending
    const url = oidc.buildAuthorizationUrl(config, {
      redirect_uri: redirectUri,
      scope: SCOPE,
      state: pending.state,
      nonce: pending.nonce,
      code_challenge: await oidc.calculatePKCECodeChallenge(pending.codeVerifier),
      code_challenge_method: 'S256',
    })
    res.redirect(302, url.href)
  })

  app.get('/callback', async (req, res) => {
    const session = getSession(req, res)
    const pending = session.pending
    if (!pending || req.query.state !== pending.state) {
      return sendError(res, 400, '登入狀態不符（state 不正確或已失效），請重新登入。')
    }
    session.pending = undefined

    let config: oidc.Configuration
    try {
      config = await getConfiguration()
    } catch {
      return sendIdpUnavailable(res)
    }

    try {
      const tokens = await oidc.authorizationCodeGrant(config, new URL(req.originalUrl, baseUrl), {
        pkceCodeVerifier: pending.codeVerifier,
        expectedState: pending.state,
        expectedNonce: pending.nonce,
        idTokenExpected: true,
      })
      const idTokenClaims = tokens.claims()
      if (!tokens.id_token || !idTokenClaims) throw new Error('Token response has no ID token')
      const userInfo = await oidc.fetchUserInfo(config, tokens.access_token, idTokenClaims.sub)
      session.signedIn = {
        idToken: tokens.id_token,
        idTokenClaims: { ...idTokenClaims },
        userInfo: { ...userInfo },
      }
      res.redirect(302, '/')
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'unknown error'
      sendError(res, 400, `登入失敗：${detail}`)
    }
  })

  app.post('/logout-local', (req, res) => {
    destroySession(req, res)
    res.redirect(302, '/')
  })

  app.post('/logout', async (req, res) => {
    const idToken = getSession(req, res).signedIn?.idToken
    destroySession(req, res)
    if (!idToken) {
      res.redirect(302, '/')
      return
    }
    let config: oidc.Configuration
    try {
      config = await getConfiguration()
    } catch {
      return sendIdpUnavailable(res)
    }
    const url = oidc.buildEndSessionUrl(config, {
      id_token_hint: idToken,
      post_logout_redirect_uri: `${baseUrl}/`,
    })
    res.redirect(302, url.href)
  })

  return app
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function claimsTable(claims: Record<string, unknown>): string {
  const rows = Object.entries(claims)
    .map(([key, value]) => {
      const text = typeof value === 'string' ? value : JSON.stringify(value)
      return `<tr><th>${escapeHtml(key)}</th><td>${escapeHtml(text)}</td></tr>`
    })
    .join('\n')
  return `<table>\n${rows}\n</table>`
}

function page(title: string, body: string): string {
  return `<!DOCTYPE html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8">
<title>${escapeHtml(title)}</title>
<style>
body { font-family: system-ui, sans-serif; max-width: 720px; margin: 2rem auto; padding: 0 1rem; }
table { border-collapse: collapse; margin-bottom: 1rem; }
th, td { border: 1px solid #ccc; padding: 0.25rem 0.5rem; text-align: left; vertical-align: top; }
td { word-break: break-all; }
form { display: inline-block; margin-right: 0.5rem; }
.error { color: #b00020; }
</style>
</head>
<body>
<h1>Dev Client</h1>
${body}
</body>
</html>`
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const issuer = process.env.ISSUER
  const clientSecret = process.env.DEV_CLIENT_SECRET
  if (!issuer || !clientSecret) {
    console.error('ISSUER and DEV_CLIENT_SECRET must be set (see .env.example)')
    process.exit(1)
  }
  const baseUrl = `http://localhost:${PORT}`
  createDevClient({ issuer, clientSecret, baseUrl }).listen(PORT, () => {
    console.log(`dev-client listening on ${baseUrl} (issuer ${issuer})`)
  })
}

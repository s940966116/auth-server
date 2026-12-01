import { z } from 'zod'

export type Config = {
  nodeEnv: 'development' | 'test' | 'production'
  port: number
  issuer: string
  databaseUrl: string
  cookieKeys: string[]
  jwksFile: string
  devClientSecret: string
  loginRateLimitPerMinute: number
}

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  ISSUER: z.url({ protocol: /^https?$/ }),
  DATABASE_URL: z.string().min(1),
  COOKIE_KEYS: z
    .string()
    .transform((value) => value.split(',').map((key) => key.trim()).filter(Boolean))
    .pipe(z.array(z.string().min(32)).min(1)),
  JWKS_FILE: z.string().min(1).default('.keys/jwks.json'),
  DEV_CLIENT_SECRET: z.string().min(1),
  LOGIN_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(10),
})

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const result = envSchema.safeParse(env)
  if (!result.success) {
    const names = [...new Set(result.error.issues.map((issue) => String(issue.path[0])))]
    throw new Error(`Invalid environment variables: ${names.join(', ')}`)
  }
  const e = result.data
  return {
    nodeEnv: e.NODE_ENV,
    port: e.PORT,
    issuer: e.ISSUER,
    databaseUrl: e.DATABASE_URL,
    cookieKeys: e.COOKIE_KEYS,
    jwksFile: e.JWKS_FILE,
    devClientSecret: e.DEV_CLIENT_SECRET,
    loginRateLimitPerMinute: e.LOGIN_RATE_LIMIT_PER_MINUTE,
  }
}

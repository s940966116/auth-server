import type { Config } from '../config.ts'

export type StarClient = {
  clientId: string
  clientSecret: string
  displayName: string
  startUrl: string
  redirectUris: string[]
  postLogoutRedirectUris: string[]
  isDefault: boolean
}

export function getClients(config: Config): StarClient[] {
  return [
    {
      clientId: 'dev-client',
      clientSecret: config.devClientSecret,
      displayName: 'Dev Client',
      startUrl: 'http://localhost:4000/login',
      redirectUris: ['http://localhost:4000/callback'],
      postLogoutRedirectUris: ['http://localhost:4000/'],
      isDefault: true,
    },
  ]
}

export function findClient(config: Config, clientId: string): StarClient | undefined {
  return getClients(config).find((client) => client.clientId === clientId)
}

export function getDefaultClient(config: Config): StarClient {
  const defaults = getClients(config).filter((client) => client.isDefault)
  if (defaults.length !== 1) {
    throw new Error(`Expected exactly one default client, found ${defaults.length}`)
  }
  return defaults[0]
}

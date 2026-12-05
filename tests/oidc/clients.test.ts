import { describe, expect, it } from 'vitest'
import { findClient, getDefaultClient } from '../../src/oidc/clients.ts'
import { testConfig } from '../helpers/env.ts'

const config = testConfig()

describe('clients', () => {
  it('清單包含測試用 client', () => {
    const client = findClient(config, 'dev-client')

    expect(client?.displayName).toBe('Dev Client')
    expect(client?.startUrl).toBe('http://localhost:4000/login')
    expect(client?.redirectUris).toEqual(['http://localhost:4000/callback'])
  })

  it('client 的密鑰來自設定', () => {
    expect(findClient(config, 'dev-client')?.clientSecret).toBe(config.devClientSecret)
  })

  it('找不到的 client 回 undefined', () => {
    expect(findClient(config, 'nope')).toBeUndefined()
  })

  it('有一個預設 client', () => {
    expect(getDefaultClient(config).clientId).toBe('dev-client')
  })
})

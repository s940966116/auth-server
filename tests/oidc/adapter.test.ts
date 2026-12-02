import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createAdapter, purgeExpired } from '../../src/oidc/adapter.ts'
import { resetDb, testDb } from '../helpers/db.ts'

const db = testDb()
const Adapter = createAdapter(db)

async function expire(type: string, id: string) {
  await db.oidcPayload.update({
    where: { type_id: { type, id } },
    data: { expiresAt: new Date(Date.now() - 1000) },
  })
}

beforeEach(async () => {
  await resetDb(db)
})

afterAll(async () => {
  await db.$disconnect()
})

describe('OIDC adapter', () => {
  it('存入後可以用 id 取回', async () => {
    const adapter = new Adapter('Session')

    await adapter.upsert('a', { foo: 1 }, 60)

    expect(await adapter.find('a')).toMatchObject({ foo: 1 })
  })

  it('找不到時回 undefined', async () => {
    const adapter = new Adapter('Session')

    expect(await adapter.find('missing')).toBeUndefined()
  })

  it('重複 upsert 會覆蓋', async () => {
    const adapter = new Adapter('Session')

    await adapter.upsert('a', { foo: 1 }, 60)
    await adapter.upsert('a', { foo: 2 }, 60)

    expect(await adapter.find('a')).toEqual({ foo: 2 })
  })

  it('不同種類的同名 id 互不影響', async () => {
    const sessions = new Adapter('Session')
    const interactions = new Adapter('Interaction')

    await sessions.upsert('a', { kind: 'session' }, 60)
    await interactions.upsert('a', { kind: 'interaction' }, 60)

    expect(await sessions.find('a')).toEqual({ kind: 'session' })
    expect(await interactions.find('a')).toEqual({ kind: 'interaction' })
  })

  it('可以用 uid 取回', async () => {
    const adapter = new Adapter('Session')

    await adapter.upsert('a', { uid: 'u1', foo: 1 }, 60)

    expect(await adapter.findByUid('u1')).toEqual({ uid: 'u1', foo: 1 })
  })

  it('可以用 userCode 取回', async () => {
    const adapter = new Adapter('DeviceCode')

    await adapter.upsert('a', { userCode: 'c1', foo: 1 }, 60)

    expect(await adapter.findByUserCode('c1')).toEqual({ userCode: 'c1', foo: 1 })
  })

  it('已過期的紀錄視為不存在', async () => {
    const adapter = new Adapter('Session')
    await adapter.upsert('a', { uid: 'u1' }, 60)

    await expire('Session', 'a')

    expect(await adapter.find('a')).toBeUndefined()
    expect(await adapter.findByUid('u1')).toBeUndefined()
  })

  it('consume 後取回的內容帶 consumed', async () => {
    const adapter = new Adapter('AuthorizationCode')
    await adapter.upsert('a', { foo: 1 }, 60)

    await adapter.consume('a')

    const found = await adapter.find('a')
    expect(typeof found?.consumed).toBe('number')
    expect(found?.consumed).toBeCloseTo(Date.now() / 1000, -1)
  })

  it('destroy 後取不回', async () => {
    const adapter = new Adapter('Session')
    await adapter.upsert('a', { foo: 1 }, 60)

    await adapter.destroy('a')

    expect(await adapter.find('a')).toBeUndefined()
  })

  it('destroy 不存在的 id 不丟錯', async () => {
    const adapter = new Adapter('Session')

    await expect(adapter.destroy('missing')).resolves.toBeUndefined()
  })

  it('revokeByGrantId 刪除同一個授權的所有紀錄', async () => {
    const adapter = new Adapter('AccessToken')
    await adapter.upsert('a', { grantId: 'g1' }, 60)
    await adapter.upsert('b', { grantId: 'g1' }, 60)
    await adapter.upsert('c', { grantId: 'g2' }, 60)

    await adapter.revokeByGrantId('g1')

    expect(await adapter.find('a')).toBeUndefined()
    expect(await adapter.find('b')).toBeUndefined()
    expect(await adapter.find('c')).toEqual({ grantId: 'g2' })
  })

  it('沒給有效時間的紀錄不會過期', async () => {
    const adapter = new Adapter('Grant')
    await adapter.upsert('a', { foo: 1 })

    expect(await adapter.find('a')).toEqual({ foo: 1 })
    await purgeExpired(db, new Date(Date.now() + 365 * 24 * 60 * 60 * 1000))
    expect(await adapter.find('a')).toEqual({ foo: 1 })
  })

  it('purgeExpired 只刪過期的', async () => {
    const adapter = new Adapter('Session')
    await adapter.upsert('old', { foo: 1 }, 60)
    await adapter.upsert('new', { foo: 2 }, 60)
    await expire('Session', 'old')

    const deleted = await purgeExpired(db)

    expect(deleted).toBe(1)
    expect(await db.oidcPayload.count()).toBe(1)
    expect(await adapter.find('new')).toEqual({ foo: 2 })
  })
})

import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import {
  createUser,
  EmailTakenError,
  findUserById,
  LOCKOUT_MS,
  MAX_FAILED_ATTEMPTS,
  verifyCredentials,
  type Clock,
} from '../../src/accounts/accounts.ts'
import { resetDb, testDb } from '../helpers/db.ts'

const db = testDb()

const EMAIL = 'demo@star.dev'
const PASSWORD = 'Password123!'
const WRONG = 'wrong-password'

let current = new Date('2026-12-01T00:00:00.000Z')
const clock: Clock = () => new Date(current)

function advance(ms: number) {
  current = new Date(current.getTime() + ms)
}

async function createDemo() {
  return createUser(db, { email: EMAIL, password: PASSWORD, displayName: 'Demo' })
}

async function readDemo() {
  return db.user.findUniqueOrThrow({ where: { email: EMAIL } })
}

async function failTimes(count: number) {
  for (let i = 0; i < count; i++) {
    await verifyCredentials(db, EMAIL, WRONG, clock)
  }
}

beforeEach(async () => {
  await resetDb(db)
  current = new Date('2026-12-01T00:00:00.000Z')
})

afterAll(async () => {
  await db.$disconnect()
})

describe('createUser', () => {
  it('建立使用者時 Email 存成小寫', async () => {
    await createUser(db, { email: '  Demo@Star.dev ', password: PASSWORD, displayName: 'Demo' })

    const user = await readDemo()
    expect(user.email).toBe('demo@star.dev')
  })

  it('建立使用者時不存明文密碼', async () => {
    await createDemo()

    const user = await readDemo()
    expect(user.passwordHash).not.toBe(PASSWORD)
    expect(user.passwordHash).not.toContain(PASSWORD)
  })

  it('建立使用者時產生 securityStamp', async () => {
    await createDemo()
    await createUser(db, { email: 'other@star.dev', password: PASSWORD, displayName: 'Other' })

    const users = await db.user.findMany()
    expect(users).toHaveLength(2)
    expect(users[0].securityStamp).not.toBe('')
    expect(users[1].securityStamp).not.toBe('')
    expect(users[0].securityStamp).not.toBe(users[1].securityStamp)
  })

  it('重複的 Email 丟 EmailTakenError', async () => {
    await createDemo()

    await expect(
      createUser(db, { email: 'DEMO@star.dev', password: PASSWORD, displayName: 'Again' }),
    ).rejects.toBeInstanceOf(EmailTakenError)
  })
})

describe('verifyCredentials', () => {
  it('正確帳密回傳使用者 id', async () => {
    const user = await createDemo()

    const result = await verifyCredentials(db, EMAIL, PASSWORD, clock)

    expect(result).toEqual({ ok: true, userId: user.id })
  })

  it('Email 不分大小寫與前後空白', async () => {
    await createDemo()

    const result = await verifyCredentials(db, '  DEMO@star.dev ', PASSWORD, clock)

    expect(result.ok).toBe(true)
  })

  it('密碼錯誤', async () => {
    await createDemo()

    const result = await verifyCredentials(db, EMAIL, WRONG, clock)

    expect(result).toEqual({ ok: false })
    expect((await readDemo()).failedCount).toBe(1)
  })

  it('帳號不存在', async () => {
    const result = await verifyCredentials(db, 'nobody@star.dev', PASSWORD, clock)

    expect(result).toEqual({ ok: false })
  })

  it('連續錯 5 次後鎖定', async () => {
    await createDemo()

    await failTimes(MAX_FAILED_ATTEMPTS)

    const user = await readDemo()
    expect(user.lockoutEnd?.getTime()).toBe(current.getTime() + LOCKOUT_MS)
  })

  it('鎖定期間正確密碼也失敗', async () => {
    await createDemo()
    await failTimes(MAX_FAILED_ATTEMPTS)

    const result = await verifyCredentials(db, EMAIL, PASSWORD, clock)

    expect(result).toEqual({ ok: false })
  })

  it('鎖定期間的嘗試不延長鎖定也不計數', async () => {
    await createDemo()
    await failTimes(MAX_FAILED_ATTEMPTS)
    const lockoutEnd = (await readDemo()).lockoutEnd

    advance(60 * 1000)
    await failTimes(3)

    const user = await readDemo()
    expect(user.lockoutEnd).toEqual(lockoutEnd)
    expect(user.failedCount).toBe(MAX_FAILED_ATTEMPTS)
  })

  it('鎖定到期後可以登入', async () => {
    await createDemo()
    await failTimes(MAX_FAILED_ATTEMPTS)

    advance(LOCKOUT_MS + 1000)
    const result = await verifyCredentials(db, EMAIL, PASSWORD, clock)

    expect(result.ok).toBe(true)
    const user = await readDemo()
    expect(user.failedCount).toBe(0)
    expect(user.lockoutEnd).toBeNull()
  })

  it('鎖定到期後有完整的 5 次機會', async () => {
    await createDemo()
    await failTimes(MAX_FAILED_ATTEMPTS)

    advance(LOCKOUT_MS + 1000)
    await failTimes(MAX_FAILED_ATTEMPTS - 1)
    const result = await verifyCredentials(db, EMAIL, PASSWORD, clock)

    expect(result.ok).toBe(true)
  })

  it('登入成功後失敗次數歸零', async () => {
    await createDemo()
    await failTimes(3)
    await verifyCredentials(db, EMAIL, PASSWORD, clock)
    await failTimes(1)

    expect((await readDemo()).failedCount).toBe(1)
  })

  it('同時送出的錯誤嘗試都會被計數', async () => {
    await createDemo()

    await Promise.all(
      Array.from({ length: MAX_FAILED_ATTEMPTS }, () => verifyCredentials(db, EMAIL, WRONG, clock)),
    )

    const user = await readDemo()
    expect(user.failedCount).toBe(MAX_FAILED_ATTEMPTS)
    expect(user.lockoutEnd).not.toBeNull()
  })
})

describe('findUserById', () => {
  it('依 id 查詢使用者', async () => {
    const created = await createDemo()

    const user = await findUserById(db, created.id)

    expect(user).toEqual({ id: created.id, email: EMAIL, emailVerified: false, displayName: 'Demo' })
    expect(user).not.toHaveProperty('passwordHash')
  })

  it('查詢不存在的 id', async () => {
    const user = await findUserById(db, '00000000-0000-0000-0000-000000000000')

    expect(user).toBeNull()
  })
})

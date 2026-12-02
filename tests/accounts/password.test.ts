import { describe, expect, it } from 'vitest'
import { hashPassword, verifyPassword } from '../../src/accounts/password.ts'

describe('password', () => {
  it('雜湊結果是 Argon2id 格式', async () => {
    const hash = await hashPassword('x')

    expect(hash.startsWith('$argon2id$')).toBe(true)
  })

  it('同一個密碼每次雜湊結果不同', async () => {
    const first = await hashPassword('Password123!')
    const second = await hashPassword('Password123!')

    expect(first).not.toBe(second)
  })

  it('正確密碼驗證通過', async () => {
    const hash = await hashPassword('Password123!')

    expect(await verifyPassword(hash, 'Password123!')).toBe(true)
  })

  it('錯誤密碼驗證失敗', async () => {
    const hash = await hashPassword('Password123!')

    expect(await verifyPassword(hash, 'Password123?')).toBe(false)
  })

  it('密碼前後的空白視為不同密碼', async () => {
    const hash = await hashPassword('pw')

    expect(await verifyPassword(hash, 'pw ')).toBe(false)
  })

  it('損壞的雜湊字串回 false 而不是丟錯', async () => {
    expect(await verifyPassword('garbage', 'x')).toBe(false)
  })
})

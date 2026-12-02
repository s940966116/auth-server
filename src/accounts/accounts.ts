import { randomBytes } from 'node:crypto'
import type { Db } from '../db.ts'
import { Prisma } from '../generated/prisma/client.ts'
import { burnHash, hashPassword, verifyPassword } from './password.ts'

export const MAX_FAILED_ATTEMPTS = 5
export const LOCKOUT_MS = 5 * 60 * 1000

export type Clock = () => Date

export class EmailTakenError extends Error {
  constructor() {
    super('Email is already registered')
    this.name = 'EmailTakenError'
  }
}

const systemClock: Clock = () => new Date()

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase()
}

function isPrismaError(error: unknown, code: string): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === code
}

export async function createUser(
  db: Db,
  input: { email: string; password: string; displayName: string },
): Promise<{ id: string; email: string; displayName: string }> {
  const passwordHash = await hashPassword(input.password)
  try {
    return await db.user.create({
      data: {
        email: normalizeEmail(input.email),
        passwordHash,
        displayName: input.displayName,
        securityStamp: randomBytes(32).toString('base64url'),
      },
      select: { id: true, email: true, displayName: true },
    })
  } catch (error) {
    if (isPrismaError(error, 'P2002')) throw new EmailTakenError()
    throw error
  }
}

export async function verifyCredentials(
  db: Db,
  email: string,
  password: string,
  now: Clock = systemClock,
): Promise<{ ok: true; userId: string } | { ok: false }> {
  const user = await db.user.findUnique({ where: { email: normalizeEmail(email) } })
  if (!user) {
    await burnHash(password)
    return { ok: false }
  }

  const at = now()
  if (user.lockoutEnd && user.lockoutEnd > at) {
    await verifyPassword(user.passwordHash, password)
    return { ok: false }
  }

  if (user.lockoutEnd) {
    await db.user.updateMany({
      where: { id: user.id, lockoutEnd: user.lockoutEnd },
      data: { failedCount: 0, lockoutEnd: null },
    })
  }

  if (!(await verifyPassword(user.passwordHash, password))) {
    await recordFailure(db, user.id, at)
    return { ok: false }
  }

  await db.user.update({
    where: { id: user.id },
    data: { failedCount: 0, lockoutEnd: null },
  })
  return { ok: true, userId: user.id }
}

async function recordFailure(db: Db, userId: string, at: Date): Promise<void> {
  let failedCount: number
  try {
    const updated = await db.user.update({
      where: { id: userId, OR: [{ lockoutEnd: null }, { lockoutEnd: { lte: at } }] },
      data: { failedCount: { increment: 1 } },
      select: { failedCount: true },
    })
    failedCount = updated.failedCount
  } catch (error) {
    if (isPrismaError(error, 'P2025')) return
    throw error
  }

  if (failedCount >= MAX_FAILED_ATTEMPTS) {
    await db.user.updateMany({
      where: { id: userId, lockoutEnd: null },
      data: { lockoutEnd: new Date(at.getTime() + LOCKOUT_MS) },
    })
  }
}

export function findUserById(
  db: Db,
  id: string,
): Promise<{ id: string; email: string; emailVerified: boolean; displayName: string } | null> {
  return db.user.findUnique({
    where: { id },
    select: { id: true, email: true, emailVerified: true, displayName: true },
  })
}

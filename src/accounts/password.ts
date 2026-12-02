import { type Algorithm, hash, verify } from '@node-rs/argon2'

const ARGON2ID = 2 as Algorithm

const OPTIONS = {
  algorithm: ARGON2ID,
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
}

export function hashPassword(password: string): Promise<string> {
  return hash(password, OPTIONS)
}

export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  try {
    return await verify(hash, password)
  } catch {
    return false
  }
}

export async function burnHash(password: string): Promise<void> {
  await hashPassword(password)
}

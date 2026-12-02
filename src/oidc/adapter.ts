import type { Db } from '../db.ts'
import type { Prisma } from '../generated/prisma/client.ts'

type Payload = Record<string, unknown>

type StoredRow = { payload: Prisma.JsonValue; consumedAt: Date | null }

export type OidcAdapter = {
  upsert(id: string, payload: Payload, expiresIn?: number): Promise<void>
  find(id: string): Promise<Payload | undefined>
  findByUid(uid: string): Promise<Payload | undefined>
  findByUserCode(userCode: string): Promise<Payload | undefined>
  consume(id: string): Promise<void>
  destroy(id: string): Promise<void>
  revokeByGrantId(grantId: string): Promise<void>
}

function optionalString(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

function notExpired(): Prisma.OidcPayloadWhereInput {
  return { OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] }
}

function toPayload(row: StoredRow | null): Payload | undefined {
  if (!row) return undefined
  const payload = row.payload as Payload
  if (!row.consumedAt) return payload
  return { ...payload, consumed: Math.floor(row.consumedAt.getTime() / 1000) }
}

const SELECT = { payload: true, consumedAt: true } as const

export function createAdapter(db: Db): new (name: string) => OidcAdapter {
  return class PrismaAdapter implements OidcAdapter {
    readonly type: string

    constructor(name: string) {
      this.type = name
    }

    async upsert(id: string, payload: Payload, expiresIn?: number): Promise<void> {
      const data = {
        payload: payload as Prisma.InputJsonObject,
        grantId: optionalString(payload.grantId),
        userCode: optionalString(payload.userCode),
        uid: optionalString(payload.uid),
        expiresAt: typeof expiresIn === 'number' ? new Date(Date.now() + expiresIn * 1000) : null,
      }
      await db.oidcPayload.upsert({
        where: { type_id: { type: this.type, id } },
        create: { type: this.type, id, ...data },
        update: { ...data, consumedAt: null },
      })
    }

    async find(id: string): Promise<Payload | undefined> {
      const row = await db.oidcPayload.findFirst({
        where: { type: this.type, id, ...notExpired() },
        select: SELECT,
      })
      return toPayload(row)
    }

    async findByUid(uid: string): Promise<Payload | undefined> {
      const row = await db.oidcPayload.findFirst({
        where: { type: this.type, uid, ...notExpired() },
        select: SELECT,
      })
      return toPayload(row)
    }

    async findByUserCode(userCode: string): Promise<Payload | undefined> {
      const row = await db.oidcPayload.findFirst({
        where: { type: this.type, userCode, ...notExpired() },
        select: SELECT,
      })
      return toPayload(row)
    }

    async consume(id: string): Promise<void> {
      await db.oidcPayload.updateMany({
        where: { type: this.type, id },
        data: { consumedAt: new Date() },
      })
    }

    async destroy(id: string): Promise<void> {
      await db.oidcPayload.deleteMany({ where: { type: this.type, id } })
    }

    async revokeByGrantId(grantId: string): Promise<void> {
      await db.oidcPayload.deleteMany({ where: { type: this.type, grantId } })
    }
  }
}

export async function purgeExpired(db: Db, now: Date = new Date()): Promise<number> {
  const { count } = await db.oidcPayload.deleteMany({ where: { expiresAt: { lte: now } } })
  return count
}

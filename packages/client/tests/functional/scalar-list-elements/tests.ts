import testMatrix from './_matrix'
// @ts-ignore
import type { PrismaClient } from './generated/prisma/client'

declare let prisma: PrismaClient

const bytesA = new Uint8Array([0, 255])
const bytesB = new Uint8Array([1, 2, 3])
const timeA = new Date('1970-01-01T03:04:05.678Z')
const timeB = new Date('1970-01-01T10:20:30.000Z')

testMatrix.setupTestSuite(
  () => {
    let id: string

    beforeEach(async () => {
      await prisma.testModel.deleteMany()
      const record = await prisma.testModel.create({ data: { bytes: [bytesA], times: [timeA] } })
      id = record.id
    })

    test('set', async () => {
      const result = await prisma.testModel.update({
        where: { id },
        data: { bytes: { set: [bytesB, bytesA] }, times: { set: [timeB, timeA] } },
      })

      expect(result).toMatchObject({ bytes: [bytesB, bytesA], times: [timeB, timeA] })
    })

    test('push with multiple elements', async () => {
      const result = await prisma.testModel.update({
        where: { id },
        data: { bytes: { push: [bytesB, bytesA] }, times: { push: [timeB, timeA] } },
      })

      expect(result).toMatchObject({ bytes: [bytesA, bytesB, bytesA], times: [timeA, timeB, timeA] })
    })

    test('equals', async () => {
      expect(await prisma.testModel.count({ where: { bytes: { equals: [bytesA] } } })).toBe(1)
      expect(await prisma.testModel.count({ where: { bytes: { equals: [bytesB] } } })).toBe(0)
      expect(await prisma.testModel.count({ where: { times: { equals: [timeA] } } })).toBe(1)
      expect(await prisma.testModel.count({ where: { times: { equals: [timeB] } } })).toBe(0)
    })

    test('hasSome', async () => {
      expect(await prisma.testModel.count({ where: { bytes: { hasSome: [bytesA, bytesB] } } })).toBe(1)
      expect(await prisma.testModel.count({ where: { bytes: { hasSome: [bytesB] } } })).toBe(0)
      expect(await prisma.testModel.count({ where: { times: { hasSome: [timeA, timeB] } } })).toBe(1)
      expect(await prisma.testModel.count({ where: { times: { hasSome: [timeB] } } })).toBe(0)
    })

    test('hasEvery', async () => {
      expect(await prisma.testModel.count({ where: { bytes: { hasEvery: [bytesA] } } })).toBe(1)
      expect(await prisma.testModel.count({ where: { bytes: { hasEvery: [bytesA, bytesB] } } })).toBe(0)
      expect(await prisma.testModel.count({ where: { times: { hasEvery: [timeA] } } })).toBe(1)
      expect(await prisma.testModel.count({ where: { times: { hasEvery: [timeA, timeB] } } })).toBe(0)
    })
  },
  {
    optOut: {
      from: ['sqlite', 'mysql', 'mongodb', 'cockroachdb', 'sqlserver'],
      reason: 'the test covers the element conversion of the PostgreSQL driver adapters',
    },
  },
)

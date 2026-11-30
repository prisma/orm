import { Debug } from '@prisma/debug'

import testMatrix from './_matrix'

// @ts-ignore this is just for type checks
declare let prisma: import('./generated/prisma/client').PrismaClient

async function countBatchCacheHits(run: () => Promise<unknown>): Promise<number> {
  const previousNamespaces = Debug.disable()
  Debug.enable('prisma:client:clientEngine')
  const warn = jest.spyOn(console, 'warn').mockImplementation()
  try {
    await run()
    return warn.mock.calls.filter((args) => args.join(' ').includes('batch query plan cache hit')).length
  } finally {
    warn.mockRestore()
    Debug.enable(previousNamespaces)
  }
}

const rows = (count: number) => Array.from({ length: count }, (_, id) => ({ id, value: id }))

// https://github.com/prisma/orm/pull/30581
testMatrix.setupTestSuite(
  () => {
    test('a batch with createMany does not store its plan in the cache', async () => {
      const batch = (count: number) =>
        prisma.$transaction([prisma.item.deleteMany(), prisma.item.createMany({ data: rows(count) })])

      const hits = await countBatchCacheHits(async () => {
        for (const count of [2, 3, 2, 3]) {
          await batch(count)
        }
      })

      expect(hits).toBe(0)
      expect(await prisma.item.count()).toBe(3)
    })

    test('a batch with createManyAndReturn does not store its plan in the cache', async () => {
      const batch = (count: number) =>
        prisma.$transaction([prisma.item.deleteMany(), prisma.item.createManyAndReturn({ data: rows(count) })])

      const hits = await countBatchCacheHits(async () => {
        for (const count of [2, 3, 2, 3]) {
          await batch(count)
        }
      })

      expect(hits).toBe(0)
    })

    test('a batch without createMany stores its plan in the cache', async () => {
      const batch = (value: number) =>
        prisma.$transaction([prisma.item.deleteMany(), prisma.item.create({ data: { id: 1, value } })])

      await batch(2)
      const hits = await countBatchCacheHits(() => batch(3))

      expect(hits).toBe(1)
      expect(await prisma.item.findMany()).toEqual([{ id: 1, value: 3 }])
    })
  },
  {
    optOut: {
      from: ['sqlite', 'mongodb', 'sqlserver', 'cockroachdb', 'mysql'],
      reason: 'The cache rule is in the client and does not depend on the database.',
    },
  },
)

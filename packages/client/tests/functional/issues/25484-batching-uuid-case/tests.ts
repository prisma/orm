import testMatrix from './_matrix'
// @ts-ignore
import type { PrismaClient } from './generated/prisma/client'

declare let prisma: PrismaClient

// https://github.com/prisma/orm/issues/25484
testMatrix.setupTestSuite(
  () => {
    const ids = ['b54e6d56-8134-4e01-8450-91b0080ba4bc', '2576212f-ff76-4b52-934b-fa639c7bdf45']

    beforeAll(async () => {
      await prisma.cup.createMany({ data: ids.map((id) => ({ id })) })
    })

    test('batched findUnique with uppercase uuid values returns the rows', async () => {
      const cups = await Promise.all(ids.map((id) => prisma.cup.findUnique({ where: { id: id.toUpperCase() } })))

      expect(cups).toEqual(ids.map((id) => ({ id })))
    })

    test('batched findUnique with the same uuid in different cases returns the row', async () => {
      const [lower, upper] = await Promise.all([
        prisma.cup.findUnique({ where: { id: ids[0] } }),
        prisma.cup.findUnique({ where: { id: ids[0].toUpperCase() } }),
      ])

      expect(lower).toEqual({ id: ids[0] })
      expect(upper).toEqual({ id: ids[0] })
    })
  },
  {
    optOut: {
      from: ['mongodb', 'sqlserver', 'mysql', 'sqlite'],
      reason: '@db.Uuid is not supported by these providers',
    },
  },
)

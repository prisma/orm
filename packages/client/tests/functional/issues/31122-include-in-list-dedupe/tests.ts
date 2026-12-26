import { Providers } from '../../_utils/providers'
import { waitFor } from '../../_utils/tests/waitFor'
import { NewPrismaClient } from '../../_utils/types'
import testMatrix from './_matrix'
// @ts-ignore
import type { PrismaClient } from './generated/prisma/client'

declare const newPrismaClient: NewPrismaClient<PrismaClient, typeof PrismaClient>

const authorId = 'author-1'
const postCount = 50

testMatrix.setupTestSuite(
  (_suiteConfig, _suiteMeta, _clientMeta, cliMeta) => {
    const usesRelationJoins = cliMeta.previewFeatures.includes('relationJoins')
    let prisma: PrismaClient
    let queryParams: unknown[][] = []

    const posts = Array.from({ length: postCount }, (_, i) => ({
      id: `post-${String(i).padStart(2, '0')}`,
      title: `Post ${i}`,
      authorId,
    }))

    beforeAll(async () => {
      prisma = newPrismaClient({
        log: [{ emit: 'event', level: 'query' }],
      })

      await prisma.user.create({ data: { id: authorId, name: 'Author' } })
      await prisma.post.createMany({ data: posts })

      // @ts-expect-error - client not typed for log opts for cross generator compatibility - can be improved once we drop the prisma-client-js generator
      prisma.$on('query', ({ params }: { params: string }) => {
        queryParams.push(JSON.parse(params))
      })
    })

    test('binds the shared foreign key of included parents once', async () => {
      queryParams = []

      const result = await prisma.post.findMany({
        include: { author: true },
        orderBy: { id: 'asc' },
      })

      expect(result).toEqual(posts.map((post) => ({ ...post, author: { id: authorId, name: 'Author' } })))

      if (usesRelationJoins) {
        return
      }

      await waitFor(() => {
        const bindingsOfAuthorId = queryParams
          .map((params) => params.filter((param) => param === authorId).length)
          .filter((count) => count > 0)
        expect(bindingsOfAuthorId).toEqual([1])
      })
    })
  },
  {
    optOut: {
      from: [Providers.MONGODB],
      reason: 'MongoDB queries have no bind parameters',
    },
  },
)

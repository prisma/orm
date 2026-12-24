import type { ContractSourceDiagnostic } from '@internal/config/config-types';
import { prisma6MongoBinding } from '@internal/target-mongo/prisma6-binding';
import { join } from 'pathe';
import { describe, expect, it } from 'vitest';
import { prisma6Contract } from '../src/provider';
import { fixturesDir, mongoSourceContext } from './support';

async function warningsOf(caseName: string): Promise<readonly ContractSourceDiagnostic[]> {
  const warnings: ContractSourceDiagnostic[] = [];
  const result = await prisma6Contract(`${caseName}/schema.prisma`, {
    binding: prisma6MongoBinding,
  }).source.load({
    ...mongoSourceContext([join(fixturesDir, caseName, 'schema.prisma')]),
    reportWarning: (warning) => warnings.push(warning),
  });
  expect(result.ok).toBe(true);
  return warnings;
}

describe('a Prisma 6 schema with relations no index serves', () => {
  it('gets one warning with the line to add for each, by the names of the schema', async () => {
    expect(await warningsOf('relations')).toEqual([
      {
        code: 'PSL.PRISMA6_MONGO_RELATION_WITHOUT_INDEX',
        severity: 'warning',
        sourceId: 'relations/schema.prisma',
        message: `No index serves these relations. A Prisma 8 include from the other side can then read the whole collection for each parent document. Prisma 6 accepts these lines, and its db push creates the indexes:
- Post.author: add @@index([authorId]) to model "Post"
- Post.coauthor: add @@index([coauthorId]) to model "Post"`,
      },
    ]);
  });

  it('gets no warning when an index serves each relation', async () => {
    expect(await warningsOf('relations-indexed')).toEqual([]);
  });
});

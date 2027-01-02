import type { ContractSourceDiagnostic } from '@internal/config/config-types';
import { describe, expect, it } from 'vitest';
import { loadPrisma6SchemaText } from './support';

async function read(models: string) {
  const warnings: ContractSourceDiagnostic[] = [];
  const result = await loadPrisma6SchemaText(
    `datasource db {
  provider = "mongodb"
}

${models}
`,
    (warning) => warnings.push(warning),
  );
  return { result, warnings };
}

describe('cuid() in a Prisma 6 schema', () => {
  it('gives one warning that lists the fields of every model', async () => {
    const { result, warnings } = await read(`model User {
  id     String  @id @default(cuid()) @map("_id")
  code   String? @default(cuid())
  newer  String  @default(cuid(2))
  hidden String  @default(cuid()) @ignore
}

model Post {
  id String @id @default(cuid()) @map("_id")
}

model Old {
  id String @id @default(cuid()) @map("_id")

  @@ignore
}`);

    expect(result.ok).toBe(true);
    expect(warnings).toEqual([
      {
        code: 'PSL.PRISMA6_MONGO_CUID_VERSION_CHANGED',
        severity: 'warning',
        message:
          'Prisma 6 generates version 1 CUIDs for @default(cuid()), and Prisma 8 generates version 2. A version 2 CUID has 24 characters and not 25, starts with any letter and not always with "c", and does not sort by creation time. So code that sorts by such a value, or checks its form, can go wrong with the values Prisma 8 generates. Stored values do not change. Write @default(cuid(2)) in this schema, and both clients generate version 2. This changes no stored value, and ends this warning. To keep version 1, pass the value in each create through Prisma 8. Fields: User.id, User.code, Post.id',
        sourceId: expect.stringMatching(/schema\.prisma$/),
        span: expect.objectContaining({ start: expect.objectContaining({ line: 6 }) }),
      },
    ]);
  });

  it('gives none when every default names version 2 or calls another function', async () => {
    const { result, warnings } = await read(`model User {
  id   String @id @default(cuid(2)) @map("_id")
  code String @default(uuid())
}`);

    expect(result.ok).toBe(true);
    expect(warnings).toEqual([]);
  });
});

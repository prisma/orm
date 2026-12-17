import { describe, expect, it } from 'vitest';
import { detectionPatterns } from '../guide-detections';

const GUIDES = {
  app: 'upgrade-instructions/pending/removed-renamed-type-names/app/instructions.md',
  extension: 'upgrade-instructions/pending/removed-renamed-type-names/extension/instructions.md',
} as const;

const schema = (field: string) => `// use prisma-8\n\nmodel A {\n  id Int @id\n  ${field}\n}\n`;

describe.each(Object.entries(GUIDES))('the %s guide', (_, guide) => {
  const matches = (id: string, content: string) =>
    detectionPatterns(guide, id).some((pattern) => pattern.test(content));

  it('detects each removed name written as a field type or an alias base', () => {
    expect(
      [
        'value SmallInt',
        'value BigIntNumber?',
        'value Numeric(10, 2)',
        'value UnboundedInt[]',
        'value Real',
        'value VarChar(12)',
        'value VarBit(8)',
        'value Int64',
        'value sql.String(5)',
      ].map((field) => matches('removed-renamed-type-names', schema(field))),
    ).toEqual(Array(9).fill(true));
    expect(
      matches('removed-renamed-type-names', `types {\n  Code = VarChar(3)\n}\n${schema('c Code')}`),
    ).toBe(true);
  });

  it('does not detect a current name that starts with a removed one, or a Prisma 7 schema', () => {
    expect([
      matches('removed-renamed-type-names', schema('value NumericString(10, 2)')),
      matches('removed-renamed-type-names', schema('value Int64Number')),
      matches('removed-renamed-type-names', schema('value sql.Varchar(5)')),
      matches(
        'removed-renamed-type-names',
        `datasource db {\n  provider = "postgresql"\n}\n${schema('value Int @db.SmallInt')}`,
      ),
    ]).toEqual([false, false, false, false]);
  });

  it('detects a removed type helper call, and not a current one', () => {
    expect([
      matches('removed-renamed-type-helpers', 'field.column(type.SmallInt());'),
      matches('removed-renamed-type-helpers', 'field.column(type.sql.String(5));'),
      matches('removed-renamed-type-helpers', 'field.column(type.NumericString(10, 2));'),
      matches('removed-renamed-type-helpers', 'field.column(type.sql.Varchar(5));'),
    ]).toEqual([true, true, false, false]);
  });
});

describe('the extension guide', () => {
  const matches = (content: string) =>
    detectionPatterns(GUIDES.extension, 'removed-scalar-type-set-keys').some((pattern) =>
      pattern.test(content),
    );

  it('detects a file that reads an exported scalar type set, and not one that only names a type', () => {
    expect([
      matches("import { sqliteScalarTypeConstructors } from '@prisma/orm-target-sqlite/target';"),
      matches('const sql = sqlTargetTypeConstructors({ sizeType }).sql;'),
      matches(
        "import { prisma7PostgresBinding } from '@prisma/orm-target-postgres/target/prisma7-binding';",
      ),
      matches('field.column(type.IntegerNumber());'),
    ]).toEqual([true, true, true, false]);
  });
});

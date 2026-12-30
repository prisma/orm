import { describe, expect, it } from 'vitest';
import { detectionPatterns } from '../guide-detections';

const GUIDES = {
  app: 'skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/instructions.md',
  extension:
    'skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/instructions.md',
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

  it('detects an unindented field, a schema whose only datasource text is a comment, and a one-line types block', () => {
    expect([
      matches('removed-renamed-type-names', 'model A {\nid Int @id\nvalue SmallInt\n}\n'),
      matches('removed-renamed-type-names', `// datasource db {\n${schema('value SmallInt')}`),
      matches('removed-renamed-type-names', 'types { Real = Real Code = VarChar(3) }\n'),
    ]).toEqual([true, true, true]);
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
      matches('removed-renamed-type-helpers', '({ field, type: t }) => field.column(t.SmallInt())'),
      matches('removed-renamed-type-helpers', 'helpers.type.VarChar(12);'),
      matches('removed-renamed-type-helpers', "type['SmallInt']();"),
      matches('removed-renamed-type-helpers', "type.sql['String'](12);"),
      matches('removed-renamed-type-helpers', "type['sql'].String(12);"),
      matches('removed-renamed-type-helpers', 'field.column(type.NumericString(10, 2));'),
      matches('removed-renamed-type-helpers', 'field.column(type.sql.Varchar(5));'),
    ]).toEqual([true, true, true, true, true, true, true, false, false]);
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
      matches('const types = stack.authoringContributions.type; pack.authoring.type.BigIntNumber;'),
      matches("control.authoring?.type?.['sql'];"),
      matches('field.column(type.IntegerNumber());'),
    ]).toEqual([true, true, true, true, true, false]);
  });

  it('detects PSL with a removed name inside a TypeScript string, and not a current name, a type helper call or a TypeScript codec type', () => {
    const inString = (content: string) =>
      detectionPatterns(GUIDES.extension, 'removed-type-names-in-typescript-strings').some(
        (pattern) => pattern.test(content),
      );
    expect([
      inString('const schema = `model A {\n  id Int @id\n  value SmallInt\n}`;'),
      inString("interpret(model('rank BigIntNumber?'));"),
      inString('const schema = "model A {\\n  label sql.String(12)\\n}";'),
      inString("interpret(model('value Int64'));"),
      inString("interpret(model('ratio Real'));"),
      inString('const schema = `model A {\n  ratio Real? @default(1)\n}`;'),
      inString('// Real numbers only, as a Real database would store them.'),
      inString("interpret(model('value Int64BigInt'));"),
      inString("interpret(model('value NumericString(10, 2)'));"),
      inString('const schema = `types {\n  Code = VarChar(3)\n}`;'),
      inString('field.column(type.SmallInt());'),
      inString('const flags: VarBit<8> = value;'),
      inString("import type { Numeric, VarBit } from '@prisma/orm-postgres/contract-builder';"),
      inString('type Row = { readonly price: Numeric<10, 2>; readonly flags: VarBit<8> };'),
    ]).toEqual([
      true,
      true,
      true,
      true,
      true,
      true,
      false,
      false,
      false,
      true,
      false,
      false,
      false,
      false,
    ]);
  });
});

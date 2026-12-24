import { contractFromJson } from '@internal/postgres/static';
import postgres from '@internal/target-postgres/control';
import { describe, expect, it } from 'vitest';
import { authorSqlContractFromPsl } from '../scalar-lists/psl-list-authoring';

const task = (fields = '') => `model Task {
  id    Int    @id
  title String
  type  String
${fields}
  @@discriminator(type)
  @@map("tasks")
}`;

const variant = (name: string, value: string, body: string) => `model ${name} {
${body}
  @@base(Task, "${value}")
}`;

async function codesOf(schema: string) {
  const result = await authorSqlContractFromPsl(schema);
  return result.diagnostics.map((diagnostic) => diagnostic.code);
}

describe('contract emit of polymorphic shapes the contract cannot honour', () => {
  it('refuses a variant field that restates a base field with another type', async () => {
    expect(await codesOf(`${task()}\n\n${variant('Bug', 'bug', '  title Int')}`)).toEqual([
      'PSL_VARIANT_FIELD_DIFFERS_FROM_BASE',
    ]);
  });

  it('refuses an own-table variant field that restates a base field with another type', async () => {
    const feature = variant('Feature', 'feature', '  title Int\n  @@map("features")');
    expect(await codesOf(`${task()}\n\n${feature}`)).toEqual([
      'PSL_VARIANT_FIELD_DIFFERS_FROM_BASE',
    ]);
  });

  it('refuses a shared-table variant field stored in the column of a base field', async () => {
    const bug = variant('Bug', 'bug', '  heading Int @map("title")');
    expect(await codesOf(`${task()}\n\n${bug}`)).toEqual(['PSL_DUPLICATE_STORED_NAME']);
  });

  it('refuses an own-table variant field stored in the column of the base key', async () => {
    const feature = variant('Feature', 'feature', '  key Int @id @map("id")\n  @@map("features")');
    expect(await codesOf(`${task()}\n\n${feature}`)).toEqual(['PSL_DUPLICATE_STORED_NAME']);
  });

  it('refuses one column given two types by two variants', async () => {
    const bug = variant('Bug', 'bug', '  a String @map("shared")');
    const chore = variant('Chore', 'chore', '  b Int? @map("shared")');
    expect(await codesOf(`${task()}\n\n${bug}\n\n${chore}`)).toEqual([
      'PSL_VARIANT_COLUMN_TYPE_CONFLICT',
    ]);
  });

  it('refuses an own-table variant of a base with no primary key', async () => {
    const keyless = task()
      .replace('id    Int    @id\n', '')
      .replace('title String', 'code  String @unique');
    const feature = variant('Feature', 'feature', '  p Int\n  @@map("features")');
    expect(await codesOf(`${keyless}\n\n${feature}`)).toEqual(['PSL_VARIANT_TABLE_NEEDS_BASE_KEY']);
  });

  it('refuses a relation of an own-table variant over the base key it restates', async () => {
    const person = 'model Person {\n  id       Int       @id\n  features Feature[]\n}';
    const feature = variant(
      'Feature',
      'feature',
      '  id     Int    @id\n  person Person @relation(fields: [id], references: [id])\n  @@map("features")',
    );
    expect(await codesOf(`${person}\n\n${task()}\n\n${feature}`)).toEqual([
      'PSL_VARIANT_CONSTRAINT_ON_INHERITED_FIELD',
    ]);
  });

  it('refuses autoincrement() on a shared-table variant field', async () => {
    const bug = variant('Bug', 'bug', '  seq Int @default(autoincrement())');
    expect(await codesOf(`${task()}\n\n${bug}`)).toEqual(['PSL_VARIANT_SHARED_AUTOINCREMENT']);
  });

  it('refuses a generated value on a shared-table variant', async () => {
    const bug = variant('Bug', 'bug', '  seenAt temporal.CreatedAt');
    expect(await codesOf(`${task()}\n\n${bug}`)).toEqual(['PSL_GENERATOR_ON_VARIANT_FIELD']);
  });

  it('refuses a relation to a shared-table variant', async () => {
    const bug = variant('Bug', 'bug', '  externalRef String');
    const note =
      'model Note {\n  id     Int    @id\n  bugRef String\n  bug    Bug    @relation(fields: [bugRef], references: [externalRef])\n}';
    expect(await codesOf(`${task()}\n\n${bug}\n\n${note}`)).toEqual([
      'PSL_RELATION_TO_STI_VARIANT',
    ]);
  });

  it('accepts a field restated exactly, and lists it once, on the base', async () => {
    const bug = variant('Bug', 'bug', '  title    String\n  severity String');
    const result = await authorSqlContractFromPsl(`${task()}\n\n${bug}`);
    expect(result.diagnostics).toEqual([]);
    const models = result.contract?.domain.namespaces['public']?.models;
    expect(Object.keys(models?.['Bug']?.fields ?? {})).toEqual(['severity']);
    expect(Object.keys(models?.['Task']?.fields ?? {})).toContain('title');
  });

  it.each([
    [
      'an exact restatement on a shared-table variant',
      `${task()}\n\n${variant('Bug', 'bug', '  title    String\n  severity String')}`,
    ],
    [
      'an exact restatement on an own-table variant',
      `${task()}\n\n${variant('Feature', 'feature', '  id       Int    @id\n  title    String\n  priority Int\n  @@map("features")')}`,
    ],
    [
      'an index of an own-table variant over the base key it restates',
      `${task()}\n\n${variant('Feature', 'feature', '  id       Int @id\n  priority Int\n  @@index([priority, id])\n  @@map("features")')}`,
    ],
    [
      'two variants giving one column one type',
      `${task()}\n\n${variant('Bug', 'bug', '  note String')}\n\n${variant('Chore', 'chore', '  note String?')}`,
    ],
    [
      'an own-table variant field on a column named like a base column',
      `${task()}\n\n${variant('Feature', 'feature', '  heading Int @map("title")\n  @@map("features")')}`,
    ],
    [
      'autoincrement() on an own-table variant',
      `${task()}\n\n${variant('Feature', 'feature', '  seq Int @default(autoincrement())\n  @@map("features")')}`,
    ],
  ])('emits %s as a contract.json the runtime loads', async (_, schema) => {
    const result = await authorSqlContractFromPsl(schema);
    expect(result.diagnostics).toEqual([]);
    if (result.contract === undefined) throw new Error('no contract');
    const json = JSON.parse(
      JSON.stringify(postgres.contractSerializer.serializeContract(result.contract)),
    );
    expect(() => contractFromJson(json)).not.toThrow();
  });
});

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

  it('refuses autoincrement() on a shared-table variant field', async () => {
    const bug = variant('Bug', 'bug', '  seq Int @default(autoincrement())');
    expect(await codesOf(`${task()}\n\n${bug}`)).toEqual(['PSL_VARIANT_SHARED_AUTOINCREMENT']);
  });

  it('accepts a field restated exactly, and lists it once, on the base', async () => {
    const bug = variant('Bug', 'bug', '  title    String\n  severity String');
    const result = await authorSqlContractFromPsl(`${task()}\n\n${bug}`);
    expect(result.diagnostics).toEqual([]);
    const models = result.contract?.domain.namespaces['public']?.models;
    expect(Object.keys(models?.['Bug']?.fields ?? {})).toEqual(['severity']);
    expect(Object.keys(models?.['Task']?.fields ?? {})).toContain('title');
  });
});

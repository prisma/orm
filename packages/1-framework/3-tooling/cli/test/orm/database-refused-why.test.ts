import { describe, expect, expectTypeOf, it } from 'vitest';
import { databaseRefusedWhy } from '../../src/orm/db/verification';

const COMMANDS = '`db update`, `db init` and `db migrate` refuse this database until';

describe('why a refused run gives no advice that would change the database', () => {
  it('names the refusal for this space', () => {
    expect(databaseRefusedWhy('this space')).toBe(
      `${COMMANDS} the database or the contract is changed as the \`CONTRACT.DATABASE_CAPABILITIES_NOT_PROVIDED\` refusal for this space says.`,
    );
  });

  it('names the one other space the database is refused for', () => {
    expect(databaseRefusedWhy(['app'])).toBe(
      `${COMMANDS} the database or the contract of space "app" is changed as the \`CONTRACT.DATABASE_CAPABILITIES_NOT_PROVIDED\` refusal for that space says.`,
    );
  });

  it('names two other spaces with "and", in the plural', () => {
    expect(databaseRefusedWhy(['app', 'pgvector'])).toBe(
      `${COMMANDS} the database or the contracts of spaces "app" and "pgvector" are changed as the \`CONTRACT.DATABASE_CAPABILITIES_NOT_PROVIDED\` refusals for those spaces say.`,
    );
  });

  it('names three other spaces with commas and a final "and"', () => {
    expect(databaseRefusedWhy(['app', 'pgvector', 'postgis'])).toBe(
      `${COMMANDS} the database or the contracts of spaces "app", "pgvector" and "postgis" are changed as the \`CONTRACT.DATABASE_CAPABILITIES_NOT_PROVIDED\` refusals for those spaces say.`,
    );
  });

  it('takes no empty list of spaces', () => {
    expectTypeOf<readonly []>().not.toExtend<Parameters<typeof databaseRefusedWhy>[0]>();
    expectTypeOf<readonly string[]>().not.toExtend<Parameters<typeof databaseRefusedWhy>[0]>();
  });
});

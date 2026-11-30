import { describe, expectTypeOf, test } from 'vitest';
import type {
  MigrationAccessChange,
  MigrationPlanSubjects,
  MigrationSubject,
  ResolvedMigrationStatement,
  ResolvedRenameStatement,
} from '../src/control/migration-statements';

describe('MigrationPlanSubjects', () => {
  test('lists the access changes under accessChanges', () => {
    expectTypeOf<MigrationPlanSubjects['accessChanges']>().toEqualTypeOf<
      readonly MigrationAccessChange[]
    >();
    expectTypeOf<MigrationPlanSubjects>().not.toHaveProperty('accessWidening');
  });
});

test('a later release may add a statement kind, so a switch over kind needs a default branch', () => {
  expectTypeOf<
    Extract<ResolvedMigrationStatement, { readonly kind: '%future added value' }>
  >().not.toBeNever();
});

test('a later release may add an entity to a kind, so a switch over entity needs a default branch', () => {
  expectTypeOf<
    Extract<ResolvedRenameStatement, { readonly entity: '%future added value' }>
  >().not.toBeNever();
  expectTypeOf<
    Extract<
      Exclude<ResolvedMigrationStatement, ResolvedRenameStatement>,
      { readonly entity: '%future added value' }
    >
  >().not.toBeNever();
});

test('a later release may add a subject kind, so a switch over it needs a default branch', () => {
  expectTypeOf<
    Extract<MigrationSubject, { readonly kind: '%future added value' }>
  >().not.toBeNever();
});

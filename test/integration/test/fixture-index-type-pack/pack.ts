/**
 * A test-only extension pack that registers one index type, `fixture_am`, whose options must be exactly `{ key_column: string }`. It is the framework's own case of an extension pack contributing an index type (ADR 210), so the framework's tests do not depend on a real extension for it. No database has a `fixture_am` access method, so it is never applied.
 */
import type { SqlControlExtensionDescriptor } from '@internal/family-sql/control';
import { defineIndexTypes } from '@internal/sql-contract/index-types';
import { type } from 'arktype';

export const fixtureIndexTypes = defineIndexTypes().add('fixture_am', {
  options: type({
    '+': 'reject',
    key_column: 'string',
  }),
});

export const fixtureIndexTypePack = {
  kind: 'extension',
  id: 'fixture-index-type',
  familyId: 'sql',
  targetId: 'postgres',
  version: '0.0.1',
  indexTypes: fixtureIndexTypes,
} as const;

export const fixtureIndexTypeControl: SqlControlExtensionDescriptor<'postgres'> = {
  ...fixtureIndexTypePack,
  create: () => ({ familyId: 'sql', targetId: 'postgres' }),
};

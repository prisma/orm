import { InvariantError } from '@internal/utils/invariant-error';
import type { FutureCase } from '@internal/utils/types';
import { describe, expect, it } from 'vitest';
import {
  type FieldSite,
  fieldSiteKey,
  type IndexSite,
  refusalDiagnostic,
  relationIndexDiagnostic,
  type SchemaSites,
} from '../src/refusal-diagnostics';

const LATER = 'later' as unknown as FutureCase;

const site = {
  source: { at: () => ({ filename: 'schema.prisma', range: {} }) },
  span: {},
  label: '@@index([email]) on model "User"',
} as unknown as IndexSite;

const sites: SchemaSites = {
  models: new Map([['User', { declaration: site, indexes: [site] }]]),
  fields: new Map(),
  enums: new Map(),
  valueObjects: new Map(),
};

describe('relationIndexDiagnostic for a reason a later release adds', () => {
  it.each(['future-reason', '__proto__', 'constructor'])('leaves the reason %s out', (reason) => {
    const field = { source: site.source, symbol: { span: {} } } as unknown as FieldSite;
    const diagnostic = relationIndexDiagnostic(
      {
        kind: 'relationIndexNameTaken',
        key: { kind: 'relation', model: 'User', relation: 'team' },
        collection: 'users',
        name: 'teamId_1',
        takenBy: { kind: 'index', model: 'User', position: 0 },
        takenByUnique: false,
        notServingReason: reason,
        localFields: ['teamId'],
        suggestedIndexName: 'teamId_lookup',
      },
      { ...sites, fields: new Map([[fieldSiteKey('User', 'team'), field]]) },
    );
    expect(diagnostic.message).toContain(
      'already has that name and does not serve the relation. Give that index another name',
    );
  });
});

describe('refusalDiagnostic for an index rule a later release adds', () => {
  it('words the rule by its name', () => {
    const diagnostic = refusalDiagnostic(
      {
        kind: 'indexShape',
        key: { kind: 'index', model: 'User', position: 0 },
        rule: 'future-rule',
        signature: '{ email: 1 }',
      },
      sites,
    );
    expect(diagnostic).toMatchObject({
      code: 'PSL_INVALID_INDEX',
      message: 'Index on model "User" breaks the index rule "future-rule"',
    });
  });

  it.each(['__proto__', 'constructor', 'toString'])(
    'words the index rule %s, an inherited property name, by its name',
    (rule) => {
      const diagnostic = refusalDiagnostic(
        {
          kind: 'indexShape',
          key: { kind: 'index', model: 'User', position: 0 },
          rule,
          signature: '{ email: 1 }',
        },
        sites,
      );
      expect(diagnostic).toMatchObject({
        message: `Index on model "User" breaks the index rule "${rule}"`,
      });
    },
  );

  it('treats a refusal of a kind it does not know as a bug of the release', () => {
    expect(() => refusalDiagnostic({ kind: LATER, key: undefined }, sites)).toThrow(InvariantError);
    expect(() =>
      refusalDiagnostic({ kind: 'validator', key: undefined, refusal: { kind: LATER } }, sites),
    ).toThrow(InvariantError);
  });
});

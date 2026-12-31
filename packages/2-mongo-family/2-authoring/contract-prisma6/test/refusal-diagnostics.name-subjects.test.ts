import { describe, expect, it } from 'vitest';
import { refusalDiagnostic } from '../src/refusal-diagnostics';

const sites = {
  fields: new Map(),
  ignoredFields: new Map(),
  indexes: new Map(),
  enums: new Map(),
  declarations: new Map(),
  collections: new Map(),
  words: new Map(),
};

function words(subject: string): string {
  return refusalDiagnostic(
    { kind: 'nameUnsupported', key: { kind: 'model', model: 'User' }, subject, name: '__proto__' },
    sites,
    'schema.prisma',
  ).message.replace(/.*cannot read or write (.*) of that name\..*$/, '$1');
}

describe('the words for each subject whose name cannot be a key', () => {
  it('names every subject of this release', () => {
    expect(
      [
        'model',
        'valueObject',
        'enum',
        'collection',
        'root',
        'field',
        'valueObjectField',
        'relation',
      ].map(words),
    ).toEqual([
      'a model',
      'a composite type',
      'an enum',
      'a collection',
      'a root',
      'a field',
      'a field',
      'a relation',
    ]);
  });

  it('treats a subject its own release cannot produce as a bug', () => {
    expect(() => words('index')).toThrow(
      'The contract builder refused the name of a subject "index".',
    );
  });
});

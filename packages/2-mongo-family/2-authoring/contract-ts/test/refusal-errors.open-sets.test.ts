import type { FutureCase } from '@internal/utils/types';
import { describe, expect, it } from 'vitest';
import { validatorRefusalKey } from '../src/build-refusals';
import { refusalError, relationIndexError } from '../src/refusal-errors';

const LATER = 'later' as unknown as FutureCase;

describe('refusalError for a value a later release adds', () => {
  it('words an index rule it has no message for by its name', () => {
    const error = refusalError({
      kind: 'indexShape',
      key: { kind: 'index', model: 'User', position: 0 },
      rule: 'future-rule',
      signature: '{ email: 1 }',
    });
    expect(error.message).toBe(
      'Model "User" index { email: 1 } breaks the index rule "future-rule".',
    );
  });

  it.each(['__proto__', 'constructor', 'toString'])(
    'words the index rule %s, an inherited property name, by its name',
    (rule) => {
      const error = refusalError({
        kind: 'indexShape',
        key: { kind: 'index', model: 'User', position: 0 },
        rule,
        signature: '{ email: 1 }',
      });
      expect(error.message).toBe(
        `Model "User" index { email: 1 } breaks the index rule "${rule}".`,
      );
    },
  );

  it.each(['future-reason', '__proto__', 'constructor'])(
    'leaves out the reason %s why an index does not serve a relation',
    (reason) => {
      const error = relationIndexError({
        kind: 'relationIndexNameTaken',
        key: { kind: 'relation', model: 'User', relation: 'team' },
        collection: 'users',
        name: 'teamId_1',
        takenBy: { kind: 'index', model: 'User', position: 0 },
        takenByUnique: false,
        notServingReason: reason,
        localFields: ['teamId'],
        suggestedIndexName: 'teamId_lookup',
      });
      expect(error.message).toContain(
        'already has that name and does not serve the relation. Give that index another name',
      );
    },
  );

  it('words a restated-field difference it does not know by its name', () => {
    const error = refusalError({
      kind: 'restatedBaseFieldDiffers',
      key: { kind: 'field', owner: { kind: 'model', name: 'Admin' }, field: 'email' },
      baseModel: 'User',
      differences: ['type', 'collation'],
    });
    expect(error.message).toContain('with a different type and collation.');
  });

  const unusableName = (subject: string) =>
    refusalError({
      kind: 'nameUnsupported',
      key: { kind: 'model', model: 'User' },
      subject,
      name: '__proto__',
    }).message;

  it('names each subject whose name cannot be a key', () => {
    expect(
      [
        'model',
        'valueObject',
        'enum',
        'root',
        'collection',
        'field',
        'valueObjectField',
        'relation',
      ].map((subject) => unusableName(subject).replace(/ is named .*/, '')),
    ).toEqual([
      'A model',
      'A value object',
      'An enum',
      'A root of model "User"',
      'A collection',
      'A field',
      'A field',
      'A relation',
    ]);
  });

  it('treats a subject its own release cannot produce as a bug', () => {
    expect(() => unusableName('index')).toThrow(
      'The contract builder refused a name of a subject it does not word, "index".',
    );
  });

  it('words each collection setting a model without a collection defines', () => {
    expect(
      ['indexes', 'collectionOptions', 'controlPolicy', 'shardKey'].map(
        (setting) =>
          refusalError({
            kind: 'collectionSettingWithoutCollection',
            key: { kind: 'collectionSettings', model: 'User' },
            setting,
          }).message,
      ),
    ).toEqual([
      'Model "User" defines indexes but has no collection to attach them to.',
      'Model "User" defines collectionOptions but has no collection to attach them to.',
      'Model "User" defines controlPolicy but has no collection to attach it to.',
      'Model "User" defines shardKey but has no collection to attach them to.',
    ]);
  });

  it('treats a refusal of a kind its own release cannot produce as a bug', () => {
    expect(() => refusalError({ kind: LATER, key: undefined })).toThrow(
      /words every refusal of its own release/,
    );
  });

  it('places no key for, and treats as a bug, a validator refusal its release cannot produce', () => {
    const refusal = { kind: LATER } as const;
    expect(validatorRefusalKey(refusal)).toBeUndefined();
    expect(() => refusalError({ kind: 'validator', key: undefined, refusal })).toThrow(
      /words every validator refusal of its own release/,
    );
  });

  it("treats a field's codec refusal its release cannot produce as a bug", () => {
    const refuse = () =>
      refusalError({
        kind: 'validator',
        key: undefined,
        refusal: {
          kind: 'fieldBsonType',
          owner: { kind: 'model', name: 'User' },
          fieldName: 'email',
          codecId: 'acme/email@1',
          refusal: { kind: LATER, reason: 'has a codec this version cannot read.' },
        },
      });
    expect(refuse).toThrow(/words every codec refusal of its own release/);
  });
});

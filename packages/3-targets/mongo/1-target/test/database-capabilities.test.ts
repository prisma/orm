import { MongoSchemaIR } from '@internal/mongo-schema-ir';
import { describe, expect, it } from 'vitest';
import { mongoTargetDescriptor } from '../src/core/migrations/control-target';
import { mongoDatabaseCapabilitiesNotProvided } from '../src/core/migrations/database-capabilities';

function refusalOf(versionText: string | undefined): string {
  const notProvided = mongoDatabaseCapabilitiesNotProvided(versionText);
  return notProvided === undefined ? 'supported' : notProvided.findings[0].kind;
}

describe('mongoDatabaseCapabilitiesNotProvided', () => {
  it.each([
    ['7.0.3', 'supported'],
    ['7.1', 'supported'],
    ['8', 'supported'],
    ['8.0.4-rc0', 'supported'],
    ['7.0.14-8', 'supported'],
    ['10.0.1', 'supported'],
    ['7.0.2', 'older-than-supported'],
    ['7.0', 'older-than-supported'],
    ['6.0.20', 'older-than-supported'],
    ['6.9', 'older-than-supported'],
    ['4.4.29-28', 'older-than-supported'],
    ['', 'version-not-read'],
    ['unknown', 'version-not-read'],
    [undefined, 'version-not-read'],
  ])('reads a server that reports %j as %s', (versionText, expected) => {
    expect(refusalOf(versionText)).toBe(expected);
  });

  it('names the numbers of an older version, without its suffix', () => {
    expect(mongoDatabaseCapabilitiesNotProvided('4.4.29-28')).toEqual({
      database: 'MongoDB',
      findings: [
        { kind: 'older-than-supported', databaseVersion: '4.4.29', oldestSupported: '7.0.3' },
      ],
    });
  });
});

describe('the databaseCapabilitiesNotProvided hook', () => {
  it('judges the version the schema was read with', () => {
    const schemaOn = (databaseVersionText: string | undefined) =>
      new MongoSchemaIR([], { fromDatabase: true, databaseVersionText });
    const contract = {} as never;

    expect(
      ['6.0.27', undefined, '7.0.50'].map(
        (version) =>
          mongoTargetDescriptor.databaseCapabilitiesNotProvided?.({
            contract,
            schema: schemaOn(version),
          })?.findings[0].kind,
      ),
    ).toEqual(['older-than-supported', 'version-not-read', undefined]);
  });
});

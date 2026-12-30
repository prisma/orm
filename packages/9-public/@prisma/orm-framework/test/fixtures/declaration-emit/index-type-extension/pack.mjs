import { defineIndexTypes } from '@prisma/orm-family-sql/contract/index-types';

const keyColumnOptions = {
  '~standard': {
    version: 1,
    vendor: 'declaration-emit-index-type-extension',
    validate: (value) => ({ value }),
  },
};

const indexTypes = defineIndexTypes().add('fixture_am', { options: keyColumnOptions });
const registeredIndexTypes = defineIndexTypes().add('fixture_registered_am', {
  options: keyColumnOptions,
});

function packFor(targetId) {
  return {
    kind: 'extension',
    id: 'fixture',
    familyId: 'sql',
    targetId,
    version: '0.0.1',
    dataTypes: [],
    types: {
      codecTypes: {
        codecDescriptors: [],
        import: {
          package: 'declaration-emit-index-type-extension/codec-types',
          named: 'CodecTypes',
          alias: 'FixtureTypes',
        },
      },
    },
    indexTypes,
  };
}

function registrationPackFor(targetId) {
  return { ...packFor(targetId), id: 'fixtureRegistration', indexTypes: registeredIndexTypes };
}

export const postgres = packFor('postgres');
export const mysql = packFor('mysql');
export const mariadb = packFor('mariadb');
export const sqlite = packFor('sqlite');
export const postgresRegistration = registrationPackFor('postgres');
export const mysqlRegistration = registrationPackFor('mysql');
export const mariadbRegistration = registrationPackFor('mariadb');
export const sqliteRegistration = registrationPackFor('sqlite');

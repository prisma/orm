import { defineIndexTypes } from '@prisma/orm-family-sql/contract/index-types';

const keyColumnOptions = {
  '~standard': {
    version: 1,
    vendor: 'declaration-emit-index-type-extension',
    validate: (value) => ({ value }),
  },
};

const indexTypes = defineIndexTypes().add('fixture_am', { options: keyColumnOptions });

function packFor(targetId) {
  return {
    kind: 'extension',
    id: 'fixture',
    familyId: 'sql',
    targetId,
    version: '0.0.1',
    indexTypes,
  };
}

export const postgres = packFor('postgres');
export const mysql = packFor('mysql');
export const mariadb = packFor('mariadb');
export const sqlite = packFor('sqlite');
export const postgresRegistration = {
  ...packFor('postgres'),
  id: 'fixtureRegistration',
  indexTypes: defineIndexTypes().add('fixture_registered_am', { options: keyColumnOptions }),
};

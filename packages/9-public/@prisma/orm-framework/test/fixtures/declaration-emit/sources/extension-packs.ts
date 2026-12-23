import pgvector from '@prisma/orm-extension-pgvector/pack';
import postgis from '@prisma/orm-extension-postgis/pack';
import { defineContract, postgres18, postgresDriver } from '@prisma/orm-postgres/contract-builder';
import citext from '@prisma/orm-postgres-contrib/citext/pack';
import cube from '@prisma/orm-postgres-contrib/cube/pack';
import fuzzystrmatch from '@prisma/orm-postgres-contrib/fuzzystrmatch/pack';
import hstore from '@prisma/orm-postgres-contrib/hstore/pack';
import ltree from '@prisma/orm-postgres-contrib/ltree/pack';
import pgTrgm from '@prisma/orm-postgres-contrib/pg_trgm/pack';
import pgcrypto from '@prisma/orm-postgres-contrib/pgcrypto/pack';
import unaccent from '@prisma/orm-postgres-contrib/unaccent/pack';

export const contract = defineContract(
  {
    requiredCapabilities: [...postgres18, ...postgresDriver],
    extensions: {
      pgvector,
      postgis,
      citext,
      pg_trgm: pgTrgm,
      unaccent,
      fuzzystrmatch,
      ltree,
      cube,
      pgcrypto,
      hstore,
    },
  },
  ({ field, model, type }) => ({
    models: {
      Item: model('Item', {
        fields: {
          id: field.column(type.Int()).id(),
          name: field.column(type.String()),
          label: field.column(type.citext.Citext()),
          embedding: field.column(type.pgvector.Vector(3)),
          path: field.column(type.ltree.Ltree()),
          point: field.column(type.cube.Cube()),
          attributes: field.column(type.hstore.Hstore()),
          place: field.column(type.postgis.Geometry(4326)),
        },
      }).sql({ table: 'item' }),
    },
  }),
);

import postgresPack from '@prisma/orm-postgres/target/pack';
import sqlFamily from '@prisma/orm-postgres/family/pack';
import mongoPack from '@prisma/orm-mongo/target/pack';
import sqlFamilyPack, { sqlTargetTypeConstructors } from '@prisma/orm-postgres/family/pack';
import type { FullTextDocument } from '@prisma/orm-postgres/target/pack';
import { param } from '@prisma/orm-mysql/relational-core/expression';
import { isStructuredError } from '@prisma/orm-postgres/utils/structured-error';
import { param as p, createRawSql } from '@prisma/orm-sqlite/relational-core/expression';

export type { FullTextDocument };
export {
  createRawSql,
  isStructuredError,
  mongoPack,
  p,
  param,
  postgresPack,
  sqlFamily,
  sqlFamilyPack,
  sqlTargetTypeConstructors,
};

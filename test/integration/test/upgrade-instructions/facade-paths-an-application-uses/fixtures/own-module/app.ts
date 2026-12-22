import postgresPack from '@prisma/orm-postgres/target';
import sqlFamily from '@prisma/orm-postgres/family';
import mongoPack from '@prisma/orm-mongo/target';
import sqlFamilyPack, { sqlTargetTypeConstructors } from '@prisma/orm-family-sql/family/pack';
import type { FullTextDocument } from '@prisma/orm-target-postgres/target/pack';
import { param } from '@prisma/orm-mysql/runtime';
import { isStructuredError } from '@prisma/orm-postgres/runtime';
import { param as p, createRawSql } from '@prisma/orm-family-sql/relational-core/expression';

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

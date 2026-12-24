import { crossRef } from '@internal/contract/types';
import { describe, expect, it } from 'vitest';
import { sqlContractFormatVersion } from '../src/format-version';
import { validateSqlContractFully } from '../src/validators';
import {
  authorForeignKey,
  contractWithAuthor,
  contractWithView,
  int4,
  tableOf,
} from './view-contract';

function withTableNamedView() {
  const contract = contractWithAuthor({ nullable: false });
  contract.storage.namespaces.public.entries.table.view = tableOf({ view: int4 });
  return contract;
}

/** `User.post`, the back side of a one-to-one relation, which is optional over the required `User.id`. */
function withOptionalBackSide() {
  const contract = contractWithAuthor({ nullable: false, foreignKey: authorForeignKey });
  contract.domain.namespaces.public.models.User.relations.post = {
    to: crossRef('Post', 'public'),
    cardinality: '1:1',
    nullable: true,
    on: { localFields: ['id'], targetFields: ['authorId'] },
  };
  return contract;
}

function acrossSpaces() {
  const contract = contractWithAuthor({ nullable: true });
  contract.domain.namespaces.public.models.Post.relations.author.to.space = 'accounts';
  return contract;
}

/** `Employee`, whose required `managerId` holds the optional relation `manager` to `Employee`. */
function withSelfRelation(foreignKeys: readonly unknown[] = []) {
  const contract = contractWithAuthor({ nullable: false });
  contract.domain.namespaces.public.models.Employee = {
    fields: {
      id: { nullable: false, type: { kind: 'scalar', codecId: 'pg/int4@1' } },
      managerId: { nullable: false, type: { kind: 'scalar', codecId: 'pg/int4@1' } },
    },
    relations: {
      manager: {
        to: crossRef('Employee', 'public'),
        cardinality: 'N:1',
        nullable: true,
        on: { localFields: ['managerId'], targetFields: ['id'] },
      },
    },
    storage: {
      table: 'employee',
      namespaceId: 'public',
      fields: { id: { column: 'id' }, managerId: { column: 'manager_id' } },
    },
  };
  contract.storage.namespaces.public.entries.table.employee = {
    ...tableOf({ id: int4, manager_id: int4 }, { foreignKeys }),
    primaryKey: { columns: ['id'] },
  };
  return contract;
}

const employeeColumn = (column: string) => ({
  namespaceId: 'public',
  tableName: 'employee',
  columns: [column],
});

describe('the content that needs format version 2', () => {
  it.each([
    ['a view', contractWithView(), 'the view "public.stock_metadata"'],
    [
      'an optional relation over required fields without a foreign key',
      contractWithAuthor({ nullable: true }),
      'the optional relation "author" of model "public:Post", whose fields are all required',
    ],
    [
      'an optional relation of a model to itself, over a required field without a foreign key',
      withSelfRelation(),
      'the optional relation "manager" of model "public:Employee", whose fields are all required',
    ],
    [
      'the same relation when the only foreign key runs the other way',
      withSelfRelation([{ source: employeeColumn('id'), target: employeeColumn('manager_id') }]),
      'the optional relation "manager" of model "public:Employee", whose fields are all required',
    ],
  ])('is %s: written as version 2, and refused in a version 1 file', (_, contract, named) => {
    expect(sqlContractFormatVersion(contract)).toBe(2);
    expect(() => validateSqlContractFully({ formatVersion: 2, ...contract })).not.toThrow();
    expect(() => validateSqlContractFully({ formatVersion: 1, ...contract })).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.VALIDATION_FAILED',
        message: expect.stringContaining(
          `is in format version 1 but has content that needs format version 2: ${named}.`,
        ),
      }),
    );
  });

  it.each([
    ['a table named "view"', withTableNamedView()],
    [
      'the optional back side of a one-to-one relation over required fields',
      withOptionalBackSide(),
    ],
    ['a required relation without a foreign key', contractWithAuthor({ nullable: false })],
    [
      'an optional relation over an optional field',
      contractWithAuthor({ nullable: true, authorIdNullable: true }),
    ],
    [
      'a required relation with a foreign key',
      contractWithAuthor({ nullable: false, foreignKey: authorForeignKey }),
    ],
    ['an optional relation over required fields to another contract space', acrossSpaces()],
  ])('is not %s, which release 8.0 reads', (_, contract) => {
    expect(sqlContractFormatVersion(contract)).toBe(1);
    expect(() => validateSqlContractFully({ formatVersion: 1, ...contract })).not.toThrow();
  });

  it.each([
    ['model', { namespace: 'public', model: 'Nobody' }],
    ['namespace', { namespace: 'nowhere', model: 'User' }],
  ])(
    'is not looked for in a relation to a %s that does not exist, which is refused for that',
    (_, to) => {
      const contract = contractWithAuthor({ nullable: true });
      contract.domain.namespaces.public.models.Post.relations.author.to = to;
      expect(() => validateSqlContractFully({ formatVersion: 1, ...contract })).toThrow(
        expect.objectContaining({
          code: 'CONTRACT.VALIDATION_FAILED',
          message: expect.stringContaining(to.model),
        }),
      );
      expect(() => validateSqlContractFully({ formatVersion: 1, ...contract })).not.toThrow(
        'needs format version 2',
      );
    },
  );
});

describe('a relation whose nullability does not follow its fields', () => {
  it('is refused when it is optional over required fields and has a foreign key', () => {
    const contract = contractWithAuthor({ nullable: true, foreignKey: authorForeignKey });
    expect(() => validateSqlContractFully({ formatVersion: 1, ...contract })).toThrow(
      'Relation "author" on model "public:Post" is nullable but every local FK column is NOT NULL (columns "author_id"), and its foreign key guarantees the related row',
    );
  });

  it('is refused when it is optional over a required field and has a foreign key to its own table', () => {
    const contract = withSelfRelation([
      { source: employeeColumn('manager_id'), target: employeeColumn('id') },
    ]);
    expect(() => validateSqlContractFully({ formatVersion: 1, ...contract })).toThrow(
      'Relation "manager" on model "public:Employee" is nullable but every local FK column is NOT NULL',
    );
  });

  it('is refused when it is required over an optional field, without a foreign key too', () => {
    expect(() =>
      validateSqlContractFully(contractWithAuthor({ nullable: false, authorIdNullable: true })),
    ).toThrow('is required but a local FK column is nullable');
  });
});

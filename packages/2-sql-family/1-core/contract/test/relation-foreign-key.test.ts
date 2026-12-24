import type { Contract, ContractToOneRelation } from '@internal/contract/types';
import { describe, expect, it } from 'vitest';
import { relationHasForeignKey } from '../src/relation-storage';
import type { SqlStorage } from '../src/types';
import { contractWithAuthor } from './view-contract';

type Stored = ReturnType<typeof contractWithAuthor>;

function hasForeignKey(stored: Stored): boolean {
  const { Post } = stored.domain.namespaces.public.models;
  const contract: Contract<SqlStorage> = stored;
  const relation: ContractToOneRelation = Post.relations.author;
  return relationHasForeignKey(contract, Post.storage, relation);
}

const foreignKey = (source: readonly string[], tableName: string, target: readonly string[]) => ({
  source: { namespaceId: 'public', tableName: 'post', columns: source },
  target: { namespaceId: 'public', tableName, columns: target },
});

const withKey = (key: unknown): Stored => contractWithAuthor({ nullable: false, foreignKey: key });

function joinedOnTenantToo(key: unknown): Stored {
  const contract = withKey(key);
  const { Post, User } = contract.domain.namespaces.public.models;
  Post.relations.author.on = {
    localFields: ['tenantId', 'authorId'],
    targetFields: ['tenantId', 'id'],
  };
  Post.storage.fields.tenantId = { column: 'tenant_id' };
  User.storage.fields.tenantId = { column: 'tenant_id' };
  return contract;
}

describe('relationHasForeignKey', () => {
  it('is true for a foreign key on the relation columns to the columns it joins on', () => {
    expect(hasForeignKey(withKey(foreignKey(['author_id'], 'user', ['id'])))).toBe(true);
  });

  it('is true when the foreign key lists the same column pairs in another order', () => {
    const key = foreignKey(['author_id', 'tenant_id'], 'user', ['id', 'tenant_id']);
    expect(hasForeignKey(joinedOnTenantToo(key))).toBe(true);
  });

  it.each([
    ['there is no foreign key', undefined],
    ['the foreign key references another table', foreignKey(['author_id'], 'account', ['id'])],
    ['the foreign key references other columns', foreignKey(['author_id'], 'user', ['legacy_id'])],
  ])('is false when %s', (_, key) => {
    expect(hasForeignKey(withKey(key))).toBe(false);
  });

  it('is false when a foreign key covers only some of the relation columns', () => {
    const key = foreignKey(['author_id'], 'user', ['id']);
    expect(hasForeignKey(joinedOnTenantToo(key))).toBe(false);
  });

  it('is true for a foreign key to a variant whose key field its base model declares', () => {
    const contract = withKey(foreignKey(['author_id'], 'admin', ['user_id']));
    const { models } = contract.domain.namespaces.public;
    models.User.storage.fields.id.column = 'user_id';
    models.Admin = {
      fields: {},
      relations: {},
      base: { namespace: 'public', model: 'User' },
      storage: { table: 'admin', namespaceId: 'public', fields: {} },
    };
    models.Post.relations.author.to.model = 'Admin';
    expect(hasForeignKey(contract)).toBe(true);
  });

  it('is false for a foreign key to the table of the base model of a variant with a table of its own', () => {
    const contract = withKey(foreignKey(['author_id'], 'user', ['id']));
    const { models } = contract.domain.namespaces.public;
    models.Admin = {
      fields: {},
      relations: {},
      base: { namespace: 'public', model: 'User' },
      storage: { table: 'admin', namespaceId: 'public', fields: {} },
    };
    models.Post.relations.author.to.model = 'Admin';
    expect(hasForeignKey(contract)).toBe(false);
  });
});

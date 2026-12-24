/**
 * Per-class unit coverage for the Mongo migration IR:
 *
 * - Every `*Call` class constructs with literal args, is frozen, computes its
 *   label + operationClass, lowers to the matching runtime op via `toOp()`,
 *   and emits the expected TypeScript expression + import requirements.
 * - Import requirements always reference `MIGRATION_MODULE`
 *   and the factory's own symbol — a regression guard against accidentally
 *   widening the import surface.
 * - Optional-args variants (`CreateIndexCall` with/without options,
 *   `CreateCollectionCall` with/without options, `CollModCall` with/without
 *   meta) omit the trailing argument when absent so rendered source stays
 *   minimal.
 */

import { Code, Decimal128, Long, ObjectId, UUID } from 'bson';
import { describe, expect, it } from 'vitest';
import { FilterEvaluator } from '../src/core/migrations/filter-evaluator';
import {
  collMod,
  createCollection,
  createIndex,
  dropCollection,
  dropIndex,
  renameCollection,
} from '../src/core/migrations/migration-factories';
import {
  CollModCall,
  CreateCollectionCall,
  CreateIndexCall,
  callInSentence,
  DropCollectionCall,
  DropIndexCall,
  MIGRATION_MODULE,
  RenameCollectionCall,
  ReplaceStoredValueCall,
} from '../src/core/migrations/op-factory-call';

describe('Mongo call classes', () => {
  describe('construction + toOp parity', () => {
    it('CreateIndexCall freezes, labels from name, collection + keys, and lowers to createIndex(...)', () => {
      const call = new CreateIndexCall('users', [{ field: 'email', direction: 1 }], {
        name: 'User_email_key',
        unique: true,
      });

      expect(Object.isFrozen(call)).toBe(true);
      expect(call).toMatchObject({
        factoryName: 'createIndex',
        operationClass: 'additive',
        label: 'Create index User_email_key on users (email:1)',
      });

      expect(call.toOp()).toEqual(
        createIndex('users', [{ field: 'email', direction: 1 }], {
          name: 'User_email_key',
          unique: true,
        }),
      );
    });

    it('CreateIndexCall prints the BSON values of its filter with their imports, and lowers to the same operation', () => {
      const keys = [{ field: 'at', direction: 1 as const }];
      const call = new CreateIndexCall('events', keys, {
        name: 'at_1',
        partialFilterExpression: {
          at: { $gte: { $date: '2020-01-01T00:00:00Z' } },
          by: { $gte: { $oid: '64b000000000000000000001' } },
          total: { $in: [{ $numberLong: '5' }, { $numberDecimal: '1.50' }, 7] },
          id: { $binary: { base64: 'ABEiM0RVZneImaq7zN3u/w==', subType: '04' } },
          low: { $gte: { $numberDouble: '-Infinity' } },
        },
      });
      const source = call.renderTypeScript();
      for (const text of [
        'new Date("2020-01-01T00:00:00.000Z")',
        'new ObjectId("64b000000000000000000001")',
        '[Long.fromString("5"), new Decimal128("1.50"), 7]',
        'new UUID("00112233-4455-6677-8899-aabbccddeeff")',
        '{ $gte: -Infinity }',
      ]) {
        expect(source).toContain(text);
      }
      expect(
        call
          .importRequirements()
          .filter(({ moduleSpecifier }) => moduleSpecifier === '@prisma/orm-mongo/bson')
          .map(({ symbol }) => symbol),
      ).toEqual(['ObjectId', 'Long', 'Decimal128', 'UUID']);
      expect(call.toOp()).toEqual(
        createIndex('events', keys, {
          name: 'at_1',
          partialFilterExpression: {
            at: { $gte: new Date('2020-01-01T00:00:00Z') },
            by: { $gte: new ObjectId('64b000000000000000000001') },
            total: { $in: [new Long(5), new Decimal128('1.50'), 7] },
            id: new UUID('00112233-4455-6677-8899-aabbccddeeff'),
            low: { $gte: Number.NEGATIVE_INFINITY },
          },
        }),
      );
    });

    it('DropIndexCall prints and imports the BSON values of its filter, also those in the scope of a Code', () => {
      const keys = [{ field: 'by', direction: 1 as const }];
      const call = new DropIndexCall('events', keys, {
        name: 'by_1',
        partialFilterExpression: {
          by: { $gte: { $oid: '64b000000000000000000001' } },
          f: { $eq: { $code: 'f()', $scope: { n: { $numberLong: '5' } } } },
        },
      });
      const source = call.renderTypeScript();
      expect(source).toContain('new ObjectId("64b000000000000000000001")');
      expect(source).toContain('new Code("f()", {"n":Long.fromString("5")})');
      expect(
        call
          .importRequirements()
          .filter(({ moduleSpecifier }) => moduleSpecifier === '@prisma/orm-mongo/bson')
          .map(({ symbol }) => symbol),
      ).toEqual(['ObjectId', 'Code', 'Long']);
      expect(call.toOp()).toEqual(
        dropIndex('events', keys, {
          name: 'by_1',
          partialFilterExpression: {
            by: { $gte: new ObjectId('64b000000000000000000001') },
            f: { $eq: new Code('f()', { n: new Long(5) }) },
          },
        }),
      );
    });

    it('DropIndexCall of an index whose filter holds an ordinary object prints that object, and asks only that there is a filter', () => {
      const call = new DropIndexCall('events', [{ field: 'by', direction: 1 }], {
        name: 'by_1',
        unique: true,
        partialFilterExpression: { by: { $gte: { $literal: { $oid: '64b0' } } } },
      });
      expect(call.renderTypeScript()).toContain('{ by: { $gte: { $oid: "64b0" } } }');
      const operation = call.toOp();
      expect(operation).not.toHaveProperty('valueFormat');
      const [check] = operation.precheck;
      const live = {
        name: 'by_1',
        key: { by: 1 },
        unique: true,
        partialFilterExpression: { by: { $gte: { $oid: '64b0' } } },
      };
      const { partialFilterExpression: _, ...withoutFilter } = live;
      const matches = (index: Record<string, unknown>) =>
        check !== undefined && new FilterEvaluator().evaluate(check.filter, index);
      expect([live, withoutFilter, { ...live, unique: false }].map(matches)).toEqual([
        true,
        false,
        false,
      ]);
    });

    it('DropIndexCall freezes, labels as widening, and lowers to dropIndex(...)', () => {
      const call = new DropIndexCall('users', [{ field: 'legacy', direction: -1 }], {
        name: 'legacy_-1',
      });

      expect(Object.isFrozen(call)).toBe(true);
      expect(call).toMatchObject({
        factoryName: 'dropIndex',
        operationClass: 'widening',
        label: 'Drop index legacy_-1 on users (legacy:-1)',
      });

      expect(call.toOp()).toEqual(
        dropIndex('users', [{ field: 'legacy', direction: -1 }], { name: 'legacy_-1' }),
      );
    });

    it('CreateCollectionCall freezes, labels additively, and lowers to createCollection(...)', () => {
      const call = new CreateCollectionCall('users');

      expect(Object.isFrozen(call)).toBe(true);
      expect(call).toMatchObject({
        factoryName: 'createCollection',
        operationClass: 'additive',
        label: 'Create collection users',
      });

      expect(call.toOp()).toEqual(createCollection('users'));
    });

    it('DropCollectionCall freezes, labels destructively, and lowers to dropCollection(...)', () => {
      const call = new DropCollectionCall('users');

      expect(Object.isFrozen(call)).toBe(true);
      expect(call).toMatchObject({
        factoryName: 'dropCollection',
        operationClass: 'destructive',
        label: 'Drop collection users',
      });

      expect(call.toOp()).toEqual(dropCollection('users'));
    });

    it('RenameCollectionCall freezes, labels as widening, and lowers to renameCollection(...)', () => {
      const call = new RenameCollectionCall('profiles', 'users');

      expect(Object.isFrozen(call)).toBe(true);
      expect(call).toMatchObject({
        factoryName: 'renameCollection',
        operationClass: 'widening',
        label: 'Rename collection profiles to users',
      });

      expect(call.toOp()).toEqual(renameCollection('profiles', 'users'));
    });

    it('CollModCall defaults operationClass to widening, uses a default label, and lowers to collMod(...)', () => {
      const call = new CollModCall('users', { validator: { $jsonSchema: { type: 'object' } } });

      expect(Object.isFrozen(call)).toBe(true);
      expect(call).toMatchObject({
        factoryName: 'collMod',
        operationClass: 'widening',
        label: 'Modify collection users',
      });

      expect(call.toOp()).toEqual(
        collMod('users', { validator: { $jsonSchema: { type: 'object' } } }),
      );
    });

    it('CollModCall carries checkDocuments into the operation and the rendered call', () => {
      const meta = {
        id: 'validator.users.update',
        label: 'Update validator on users',
        operationClass: 'widening',
        checkDocuments: true,
      } as const;
      const call = new CollModCall(
        'users',
        { validator: { $jsonSchema: { type: 'object' } } },
        meta,
      );

      expect(call.toOp()).toEqual(
        collMod('users', { validator: { $jsonSchema: { type: 'object' } } }, meta),
      );
      expect(call.renderTypeScript()).toContain('checkDocuments: true');
    });

    it('CollModCall honors caller-supplied meta.label and meta.operationClass and passes meta through toOp', () => {
      const call = new CollModCall(
        'users',
        { validator: { $jsonSchema: { type: 'object' } } },
        { label: 'Tighten users validator', operationClass: 'widening' },
      );

      expect(call).toMatchObject({
        operationClass: 'widening',
        label: 'Tighten users validator',
      });

      expect(call.toOp()).toEqual(
        collMod(
          'users',
          { validator: { $jsonSchema: { type: 'object' } } },
          { label: 'Tighten users validator', operationClass: 'widening' },
        ),
      );
    });
  });

  describe('renderTypeScript + importRequirements', () => {
    it('CreateIndexCall emits the factory call with options and imports createIndex only', () => {
      const call = new CreateIndexCall('users', [{ field: 'email', direction: 1 }], {
        name: 'email_1',
        unique: true,
      });

      expect(call.renderTypeScript()).toBe(
        'createIndex("users", [{ field: "email", direction: 1 }], { name: "email_1", unique: true })',
      );
      expect(call.importRequirements()).toEqual([
        { moduleSpecifier: MIGRATION_MODULE, symbol: 'createIndex' },
      ]);
    });

    it('CreateIndexCall always writes the index name', () => {
      const call = new CreateIndexCall('users', [{ field: 'email', direction: 1 }], {
        name: 'email_1',
      });

      expect(call.renderTypeScript()).toBe(
        'createIndex("users", [{ field: "email", direction: 1 }], { name: "email_1" })',
      );
    });

    it('DropIndexCall emits the name and options and imports dropIndex only', () => {
      const call = new DropIndexCall('users', [{ field: 'legacy', direction: 1 }], {
        name: 'User_legacy_key',
        unique: true,
      });

      expect(call.renderTypeScript()).toBe(
        'dropIndex("users", [{ field: "legacy", direction: 1 }], { name: "User_legacy_key", unique: true })',
      );
      expect(call.importRequirements()).toEqual([
        { moduleSpecifier: MIGRATION_MODULE, symbol: 'dropIndex' },
      ]);
    });

    it('CreateCollectionCall omits the trailing options argument when no options supplied', () => {
      const call = new CreateCollectionCall('users');

      expect(call.renderTypeScript()).toBe('createCollection("users")');
      expect(call.importRequirements()).toEqual([
        { moduleSpecifier: MIGRATION_MODULE, symbol: 'createCollection' },
      ]);
    });

    it('CreateCollectionCall emits the options argument when supplied', () => {
      const call = new CreateCollectionCall('sessions', { capped: true, size: 1024 });

      expect(call.renderTypeScript()).toBe(
        'createCollection("sessions", { capped: true, size: 1024 })',
      );
    });

    it('DropCollectionCall emits a single positional arg and imports dropCollection only', () => {
      const call = new DropCollectionCall('users');

      expect(call.renderTypeScript()).toBe('dropCollection("users")');
      expect(call.importRequirements()).toEqual([
        { moduleSpecifier: MIGRATION_MODULE, symbol: 'dropCollection' },
      ]);
    });

    it('RenameCollectionCall emits the source and target names and imports renameCollection only', () => {
      const call = new RenameCollectionCall('profiles', 'users');

      expect(call.renderTypeScript()).toBe('renameCollection("profiles", "users")');
      expect(call.importRequirements()).toEqual([
        { moduleSpecifier: MIGRATION_MODULE, symbol: 'renameCollection' },
      ]);
    });

    it('CollModCall omits the trailing meta argument when no meta supplied', () => {
      const call = new CollModCall('users', { validator: { $jsonSchema: { type: 'object' } } });

      expect(call.renderTypeScript()).toBe(
        'collMod("users", { validator: { $jsonSchema: { type: "object" } } })',
      );
      expect(call.importRequirements()).toEqual([
        { moduleSpecifier: MIGRATION_MODULE, symbol: 'collMod' },
      ]);
    });

    it('CollModCall emits the meta argument when supplied', () => {
      const call = new CollModCall(
        'users',
        { validator: { $jsonSchema: { type: 'object' } } },
        { label: 'Tighten', operationClass: 'widening' },
      );

      expect(call.renderTypeScript()).toBe(
        'collMod("users", { validator: { $jsonSchema: { type: "object" } } }, { label: "Tighten", operationClass: "widening" })',
      );
    });
  });
});

describe('callInSentence', () => {
  it('writes a __proto__ key as a computed key', () => {
    const call = new ReplaceStoredValueCall({
      collection: 'tasks',
      field: 'meta',
      from: 'issue',
      to: { $literal: Object.fromEntries([['__proto__', 1]]) },
    });
    const source = callInSentence(call);
    expect(source).toBe(
      'replaceStoredValue({ collection: "tasks", field: "meta", from: "issue", to: { $literal: { ["__proto__"]: 1 } } })',
    );
  });
});

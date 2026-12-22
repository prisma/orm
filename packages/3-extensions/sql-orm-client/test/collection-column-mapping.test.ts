import { describe, expect, it } from 'vitest';
import {
  mapCursorValuesToColumns,
  mapFieldsToColumnRefs,
  mapSelectedFieldsToColumns,
} from '../src/collection-column-mapping';
import { columnOfCallerField, getModelFieldColumns } from '../src/collection-contract';
import { createCollectionTables } from '../src/collection-tables';
import {
  buildMixedPolyContract,
  columnPassedForField,
  deserializeTestContract,
  fieldUnknown,
  getTestContract,
  storedTestContract,
} from './helpers';

describe('collection-column-mapping', () => {
  const contract = getTestContract();

  const columnOfModelField = (c: typeof contract, ns: string, model: string, field: string) =>
    columnOfCallerField(c, ns, getModelFieldColumns(c, ns, model), model, field);

  it('columnOfCallerField() resolves fields and refuses a name that is not a field', () => {
    expect(columnOfModelField(contract, 'public', 'Post', 'userId')).toBe('user_id');
    expect(() => columnOfModelField(contract, 'public', 'Post', 'customField')).toThrow(
      fieldUnknown('Post', 'customField'),
    );
  });

  it('columnOfCallerField() refuses a column name that is not also a field name', () => {
    expect(() => columnOfModelField(contract, 'public', 'Post', 'user_id')).toThrow(
      columnPassedForField('Post', 'user_id', 'userId'),
    );
  });

  it('getModelFieldColumns() includes a field a variant inherits from its base', () => {
    const polyContract = buildMixedPolyContract();
    expect(columnOfModelField(polyContract, 'public', 'Bug', 'title')).toBe('title');
  });

  it('mapFieldsToColumnRefs() maps fields to the table that holds them, and refuses a name that is not a field', () => {
    const tables = createCollectionTables(contract, 'public', 'Post');
    expect(
      mapFieldsToColumnRefs(contract, 'public', 'Post', tables, undefined, ['id', 'userId']),
    ).toEqual([tables.root.column('id'), tables.root.column('user_id')]);
    expect(() =>
      mapFieldsToColumnRefs(contract, 'public', 'Post', tables, undefined, ['id', 'user_id']),
    ).toThrow(columnPassedForField('Post', 'user_id', 'userId'));
  });

  it('mapFieldsToColumnRefs() places a narrowed variant field on its own table, and refuses another variant field', () => {
    const polyContract = buildMixedPolyContract();
    const tables = createCollectionTables(polyContract, 'public', 'Task');
    const features = tables.variants.get('feature');
    expect(
      mapFieldsToColumnRefs(polyContract, 'public', 'Task', tables, 'feature', [
        'title',
        'priority',
      ]),
    ).toEqual([tables.root.column('title'), features?.column('priority')]);
    expect(
      mapFieldsToColumnRefs(polyContract, 'public', 'Task', tables, 'bug', ['severity']),
    ).toEqual([tables.root.column('severity')]);
    expect(() =>
      mapFieldsToColumnRefs(polyContract, 'public', 'Task', tables, 'bug', ['priority']),
    ).toThrow(fieldUnknown('Bug', 'priority'));
    expect(() =>
      mapFieldsToColumnRefs(polyContract, 'public', 'Task', tables, undefined, ['severity']),
    ).toThrow(fieldUnknown('Task', 'severity'));
  });

  it('mapSelectedFieldsToColumns() accepts the fields of the variants in scope only', () => {
    const polyContract = buildMixedPolyContract();
    expect(
      mapSelectedFieldsToColumns(polyContract, 'public', 'Task', undefined, ['title', 'severity']),
    ).toEqual(['title', 'severity']);
    expect(() =>
      mapSelectedFieldsToColumns(polyContract, 'public', 'Task', 'bug', ['priority']),
    ).toThrow(fieldUnknown('Bug', 'priority'));
    expect(() =>
      mapSelectedFieldsToColumns(contract, 'public', 'Post', undefined, ['user_id']),
    ).toThrow(columnPassedForField('Post', 'user_id', 'userId'));
  });

  it('mapCursorValuesToColumns() maps field names to columns', () => {
    expect(
      mapCursorValuesToColumns(
        contract,
        'public',
        'Post',
        createCollectionTables(contract, 'public', 'Post'),
        undefined,
        { id: 1, userId: 2 },
      ),
    ).toEqual({
      id: 1,
      user_id: 2,
    });
  });

  it('mapCursorValuesToColumns() refuses an undefined value, and its fix keeps the other fields', () => {
    expect(() =>
      mapCursorValuesToColumns(
        contract,
        'public',
        'Post',
        createCollectionTables(contract, 'public', 'Post'),
        undefined,
        { userId: 2, id: undefined },
      ),
    ).toThrow(
      expect.objectContaining({
        code: 'ORM.CURSOR_VALUE_MISSING',
        message: 'Cannot page Post from a cursor whose id is undefined',
        why: 'Leaving the field out would return the first page again.',
        fix: 'If the cursor is required, check id before the query. If it is optional, write .with((q) => id !== undefined && q.cursor({ userId, id })), which returns the first page when there is no value.',
        meta: { model: 'Post', field: 'id', column: 'id', method: 'cursor' },
      }),
    );
  });

  it('mapCursorValuesToColumns() refuses a name that is not a field', () => {
    expect(() =>
      mapCursorValuesToColumns(
        contract,
        'public',
        'Post',
        createCollectionTables(contract, 'public', 'Post'),
        undefined,
        { user_id: 2 },
      ),
    ).toThrow(columnPassedForField('Post', 'user_id', 'userId'));
  });
});

describe('a cursor on a variant column named like a base column', () => {
  it('keeps the two columns apart, by key and in the boundary', () => {
    const stored = storedTestContract(buildMixedPolyContract()) as {
      storage: {
        namespaces: { public: { entries: { table: Record<string, { columns: object }> } } };
      };
      domain: {
        namespaces: Record<
          string,
          { models: Record<string, { fields: object; storage: { fields: object } }> }
        >;
      };
    };
    const features = stored.storage.namespaces.public.entries.table['features'];
    if (features !== undefined) {
      features.columns = {
        ...features.columns,
        title: { many: false, dataType: 'pg/text', codecId: 'pg/text@1', nullable: false },
      };
    }
    const feature = stored.domain.namespaces['public']?.models['Feature'];
    if (feature !== undefined) {
      feature.fields = {
        ...feature.fields,
        label: { many: false, nullable: false, type: { kind: 'scalar', codecId: 'pg/text@1' } },
      };
      feature.storage.fields = { ...feature.storage.fields, label: { column: 'title' } };
    }
    const polyContract = deserializeTestContract(stored);
    const tables = createCollectionTables(polyContract, 'public', 'Task');
    const featureTable = tables.variants.get('feature');
    const cursor = mapCursorValuesToColumns(polyContract, 'public', 'Task', tables, 'feature', {
      title: 'a',
      label: 'b',
    });
    expect(cursor).toEqual({ title: 'a', [`${featureTable?.alias}__title`]: 'b' });
  });
});

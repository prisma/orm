import type { JsonValue } from '@internal/contract/types';
import {
  type AnyCodecDescriptor,
  type AnyCodecDescriptorTemplate,
  assembleDataTypes,
  type DataType,
  dataType,
  dataTypeId,
} from '@internal/framework-components/codec';
import type { ControlExtensionDescriptor } from '@internal/framework-components/control';
import type { RuntimeExtensionDescriptor } from '@internal/framework-components/execution';
import { sqlDataType } from '@internal/sql-contract/data-type';
import {
  BinaryExpr,
  CodecJsonValueProjection,
  ColumnRef,
  JsonArrayAggExpr,
  JsonObjectExpr,
  ParamRef,
  type ProjectionExpr,
  ProjectionItem,
  SelectAst,
  TableSource,
} from '@internal/sql-relational-core/ast';
import type { AnyPostgresCodecDescriptor } from '@internal/target-postgres/codec-descriptor';
import { postgresCodec } from '@internal/target-postgres/codec-descriptor';
import {
  assemblePostgresCodecRegistry,
  createPostgresCodecRegistryWithBuiltins,
} from '@internal/target-postgres/codec-registry';
import postgresTargetControlDescriptor from '@internal/target-postgres/control';
import { postgresDataTypes } from '@internal/target-postgres/data-types';
import postgresRuntimeTargetDescriptor from '@internal/target-postgres/runtime';
import { postgresCodecDescriptorRegistry } from '@internal/target-postgres/test';
import { applicationDomainOf } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { TestSqlContractSerializer as SqlContractSerializer } from '../../../../2-sql-family/9-family/test/test-sql-contract-serializer';
import { createPostgresAdapter } from '../src/core/adapter';
import type { PostgresContract } from '../src/core/types';
import postgresAdapterControlDescriptor from '../src/exports/control';
import postgresRuntimeAdapterDescriptor from '../src/exports/runtime';
import {
  createComposedPostgresAdapter,
  createComposedPostgresControlAdapter,
} from './helpers/composed-adapter';
import { createTestPostgresControlAdapter } from './helpers/test-control-adapter';
import { defineTestCodec } from './test-codec';

/** The data types the fixture codecs of one contribution represent, so assembly finds them. */
/** A fixture codec's data type: its own id without the version. */
const fixtureTypeId = (codecId: string) => dataTypeId(codecId.split('@')[0] ?? codecId);

const writtenFixtureTypes = new Map<string, DataType>();

function fixtureSqlDataType(codecId: string, name: string): DataType {
  const type = sqlDataType(fixtureTypeId(codecId), {
    read: (json) => json,
    texts: [{ text: name, written: true }],
  });
  writtenFixtureTypes.set(type.id, type);
  return type;
}

const fixtureDataTypes = (descriptors: readonly { readonly dataType?: string }[]) =>
  [...new Set(descriptors.map((descriptor) => descriptor.dataType))]
    .filter((id): id is string => id !== undefined)
    .map((id) => writtenFixtureTypes.get(id) ?? dataType(id, { read: (json) => json }));

const contract = new SqlContractSerializer().deserializeContract({
  formatVersion: 1,
  target: 'postgres',
  targetFamily: 'sql',
  profileHash: 'sha256:postgres-codec-registry-composition',
  roots: {},
  requiredCapabilities: [],
  extensions: {},
  meta: {},
  storage: {
    storageHash: 'sha256:postgres-codec-registry-composition',
    namespaces: {
      __unbound__: {
        id: '__unbound__',
        entries: {
          table: {
            records: {
              columns: {
                id: { codecId: 'pg/int4@1', dataType: 'pg/int4', nullable: false },
                document: { codecId: 'arktype/json@1', dataType: 'pg/jsonb', nullable: false },
                embedding: { codecId: 'pg/vector@1', dataType: 'pgvector/vector', nullable: false },
                location: {
                  codecId: 'pg/geometry@1',
                  dataType: 'postgis/geometry',
                  nullable: false,
                },
              },
              uniques: [],
              indexes: [],
              foreignKeys: [],
            },
          },
        },
      },
    },
  },
  domain: applicationDomainOf({ models: {} }),
}) as PostgresContract;

function genericDescriptor(codecId: string, type?: DataType): AnyCodecDescriptorTemplate {
  const codec = defineTestCodec({
    typeId: codecId,
    dataType: type,
    toWire: (value: JsonValue): JsonValue => value,
    fromWire: (wire: JsonValue): JsonValue => wire,
  });
  return {
    codecId,
    traits: ['equality'],
    paramsSchema: undefined,
    isParameterized: false,
    factory: () => () => codec,
  };
}

function postgresDescriptor(
  codecId: string,
  typeText: string,
  onProjection?: () => void,
): AnyPostgresCodecDescriptor {
  const type = fixtureSqlDataType(codecId, typeText);
  const template = genericDescriptor(codecId, type);
  return postgresCodec(Object.assign(template, { jsonType: 'any' as const }), {
    dataType: type,
    jsonProjection(expression: ProjectionExpr): ProjectionExpr {
      onProjection?.();
      return expression;
    },
    factory: (_descriptor, _type, params) => template.factory(params),
  });
}

function transformingPostgresDescriptor(
  codecId: string,
  typeText: string,
  onMaterialize?: () => void,
): AnyPostgresCodecDescriptor {
  const type = fixtureSqlDataType(codecId, typeText);
  const codec = defineTestCodec({
    typeId: codecId,
    dataType: type,
    toWire: (value: string): string => `encoded:${value}`,
    fromWire: (wire: string): string => wire,
  });
  const descriptor: AnyCodecDescriptorTemplate = {
    codecId,
    traits: ['equality'],
    paramsSchema: undefined,
    isParameterized: false,
    factory: () => () => {
      onMaterialize?.();
      return codec;
    },
  };
  return postgresCodec(Object.assign(descriptor, { jsonType: 'any' as const }), {
    dataType: type,
    jsonProjection: (expression: ProjectionExpr) => expression,
    factory: (_descriptor, _type, params) => descriptor.factory(params),
  });
}

function runtimeExtension(
  id: string,
  descriptors: readonly AnyCodecDescriptor[],
): RuntimeExtensionDescriptor<'sql', 'postgres'> {
  return {
    kind: 'extension',
    id,
    version: '0.0.1',
    familyId: 'sql',
    targetId: 'postgres',
    dataTypes: fixtureDataTypes(descriptors),
    types: { codecTypes: { codecDescriptors: descriptors } },
    create() {
      return { familyId: 'sql', targetId: 'postgres' };
    },
  };
}

function controlExtension(
  id: string,
  descriptors: readonly AnyCodecDescriptor[],
): ControlExtensionDescriptor<'sql', 'postgres'> {
  return {
    kind: 'extension',
    id,
    version: '0.0.1',
    familyId: 'sql',
    targetId: 'postgres',
    dataTypes: fixtureDataTypes(descriptors),
    types: { codecTypes: { codecDescriptors: descriptors } },
    create() {
      return { familyId: 'sql', targetId: 'postgres' };
    },
  };
}

function selectWithParam(column: string, codecId: string, value: unknown) {
  return SelectAst.from(TableSource.named('records'))
    .withProjection([ProjectionItem.of('id', ColumnRef.of('records', 'id'))])
    .withWhere(
      BinaryExpr.eq(
        ColumnRef.of('records', column),
        ParamRef.of(value, { name: column, codec: { codecId } }),
      ),
    );
}

describe('PostgreSQL adapter codec registry composition', () => {
  it('assembles the same immutable ordered target registry for runtime and control components', () => {
    const arktypeJson = postgresDescriptor('arktype/json@1', 'jsonb');
    const pgvector = postgresDescriptor('pg/vector@1', 'vector');
    const postgis = postgresDescriptor('pg/geometry@1', 'geometry');
    const runtimeExtensions = [
      runtimeExtension('arktype-json', [arktypeJson]),
      runtimeExtension('pgvector', [pgvector]),
      runtimeExtension('postgis', [postgis]),
    ];
    const controlExtensions = [
      controlExtension('arktype-json', [arktypeJson]),
      controlExtension('pgvector', [pgvector]),
      controlExtension('postgis', [postgis]),
    ];

    const runtimeComponents = [
      postgresRuntimeTargetDescriptor,
      postgresRuntimeAdapterDescriptor,
      ...runtimeExtensions,
    ];
    const controlComponents = [
      postgresTargetControlDescriptor,
      postgresAdapterControlDescriptor,
      ...controlExtensions,
    ];
    const runtimeRegistry = assemblePostgresCodecRegistry(
      runtimeComponents,
      assembleDataTypes(runtimeComponents).lookup,
    );
    const controlRegistry = assemblePostgresCodecRegistry(
      controlComponents,
      assembleDataTypes(controlComponents).lookup,
    );
    const expectedIds = [
      ...Array.from(postgresCodecDescriptorRegistry.values(), (descriptor) => descriptor.codecId),
      'arktype/json@1',
      'pg/vector@1',
      'pg/geometry@1',
    ];

    expect(Object.isFrozen(runtimeRegistry)).toBe(true);
    expect(Object.isFrozen(controlRegistry)).toBe(true);
    expect(Array.from(runtimeRegistry.values(), (descriptor) => descriptor.codecId)).toEqual(
      expectedIds,
    );
    expect(Array.from(controlRegistry.values(), (descriptor) => descriptor.codecId)).toEqual(
      expectedIds,
    );
  });

  it('uses all extension target descriptors in runtime and control lowering with byte-identical SQL', () => {
    const descriptors = [
      postgresDescriptor('arktype/json@1', 'jsonb'),
      postgresDescriptor('pg/vector@1', 'vector'),
      postgresDescriptor('pg/geometry@1', 'geometry'),
    ] as const;
    const runtimeAdapter = createComposedPostgresAdapter({
      extensions: [
        runtimeExtension('arktype-json', [descriptors[0]]),
        runtimeExtension('pgvector', [descriptors[1]]),
        runtimeExtension('postgis', [descriptors[2]]),
      ],
    });
    const controlAdapter = createComposedPostgresControlAdapter({
      extensions: [
        controlExtension('arktype-json', [descriptors[0]]),
        controlExtension('pgvector', [descriptors[1]]),
        controlExtension('postgis', [descriptors[2]]),
      ],
    });
    const cases = [
      { column: 'document', codecId: 'arktype/json@1', value: { name: 'Ada' }, cast: 'jsonb' },
      { column: 'embedding', codecId: 'pg/vector@1', value: [0.1, 0.2], cast: 'vector' },
      {
        column: 'location',
        codecId: 'pg/geometry@1',
        value: { type: 'Point', coordinates: [1, 2] },
        cast: 'geometry',
      },
    ];

    for (const testCase of cases) {
      const ast = selectWithParam(testCase.column, testCase.codecId, testCase.value);
      const runtime = runtimeAdapter.lower(ast, { contract });
      const control = controlAdapter.lower(ast, { contract });

      expect(runtime.sql).toContain(`$1::${testCase.cast}`);
      expect(control).toEqual(runtime);
    }
  });

  it('keeps bare construction built-ins-only', () => {
    const adapter = createPostgresAdapter();
    const ast = selectWithParam('embedding', 'pg/vector@1', [0.1, 0.2]);

    expect(() => adapter.lower(ast, { contract })).toThrow(/codecId "pg\/vector@1"/);
  });

  it('refuses at construction a codec whose data type no contribution registers', () => {
    const descriptor = transformingPostgresDescriptor('app/unregistered@1', 'citext');

    expect(() => createPostgresAdapter({ codecDescriptors: [descriptor] })).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.DATA_TYPE_UNREGISTERED',
        meta: { codecId: 'app/unregistered@1', dataType: 'app/unregistered' },
      }),
    );
  });

  it('derives direct runtime materialization and native-type rendering from one descriptor contribution', () => {
    let materializations = 0;
    const descriptor = transformingPostgresDescriptor('app/direct-runtime@1', 'citext', () => {
      materializations += 1;
    });
    const adapter = createPostgresAdapter({
      codecDescriptors: [descriptor],
      dataTypes: fixtureDataTypes([descriptor]),
    });
    const ast = selectWithParam('document', descriptor.codecId, 'Ada');

    expect(materializations).toBe(1);
    expect(adapter.lower(ast, { contract })).toEqual({
      sql: 'SELECT "records"."id" AS "id" FROM "records" WHERE "records"."document" = $1::citext',
      params: [{ kind: 'literal', value: 'Ada' }],
    });
  });

  it('derives direct control materialization and native-type rendering from one descriptor contribution', async () => {
    const descriptor = transformingPostgresDescriptor('app/direct-control@1', 'citext');
    const dataTypeLookup = assembleDataTypes([
      { id: 'postgres', dataTypes: postgresDataTypes },
      { id: 'fixture', dataTypes: fixtureDataTypes([descriptor]) },
    ]).lookup;
    const codecRegistry = createPostgresCodecRegistryWithBuiltins([descriptor], dataTypeLookup);
    const adapter = createTestPostgresControlAdapter(codecRegistry, dataTypeLookup);
    const ast = selectWithParam('document', descriptor.codecId, 'Ada');

    await expect(adapter.lowerToExecuteRequest(ast, { contract })).resolves.toEqual({
      sql: 'SELECT "records"."id" AS "id" FROM "records" WHERE "records"."document" = $1::citext',
      params: ['encoded:Ada'],
    });
  });

  it('rejects raw, wrong-target, and malformed contributions before lowering on both planes', () => {
    // Each carries a data type its contribution registers, so the descriptor-validity check is the
    // only one that can fire.
    const raw = { ...genericDescriptor('app/raw@1'), dataType: fixtureTypeId('app/raw@1') };
    const wrongTarget = {
      ...genericDescriptor('app/wrong-target@1'),
      dataType: fixtureTypeId('app/wrong-target@1'),
      descriptorKind: 'sqlite-codec',
      projectJson: (expression: ProjectionExpr) => expression,
    } as const;
    const malformed = {
      ...genericDescriptor('app/malformed@1'),
      dataType: fixtureTypeId('app/malformed@1'),
      descriptorKind: 'postgres-codec',
      projectJson: undefined,
    } as const;

    const invalid = [raw, wrongTarget, malformed] as unknown as AnyCodecDescriptor[];
    for (const descriptor of invalid) {
      expect(() =>
        createComposedPostgresAdapter({
          extensions: [runtimeExtension('invalid-runtime', [descriptor])],
        }),
      ).toThrow(/not a valid PostgreSQL codec descriptor/);
      expect(() =>
        createComposedPostgresControlAdapter({
          extensions: [controlExtension('invalid-control', [descriptor])],
        }),
      ).toThrow(/not a valid PostgreSQL codec descriptor/);
    }
  });

  it('rejects duplicate target descriptor ids during composition', () => {
    const duplicate = postgresDescriptor('pg/text@1', 'text');

    expect(() =>
      createComposedPostgresAdapter({
        extensions: [{ ...runtimeExtension('duplicate-runtime', [duplicate]), dataTypes: [] }],
      }),
    ).toThrow(/Duplicate PostgreSQL codec descriptor id.*pg\/text@1/);
    expect(() =>
      createComposedPostgresControlAdapter({
        extensions: [{ ...controlExtension('duplicate-control', [duplicate]), dataTypes: [] }],
      }),
    ).toThrow(/Duplicate codec descriptor.*pg\/text@1/);
  });

  it('asks a composed descriptor how to project every JSON entry it owns', () => {
    let projectionCalls = 0;
    const descriptor = postgresDescriptor('app/json-hook@1', 'jsonb', () => {
      projectionCalls += 1;
    });
    const runtimeAdapter = createComposedPostgresAdapter({
      extensions: [runtimeExtension('json-hook-runtime', [descriptor])],
    });
    const controlAdapter = createComposedPostgresControlAdapter({
      extensions: [controlExtension('json-hook-control', [descriptor])],
    });
    const projection = new CodecJsonValueProjection(ColumnRef.of('records', 'document'), {
      codecId: descriptor.codecId,
    });
    const ast = SelectAst.from(TableSource.named('records')).withProjection([
      ProjectionItem.of(
        'object',
        JsonObjectExpr.fromEntries([JsonObjectExpr.entry('value', projection)]),
      ),
      ProjectionItem.of('array', JsonArrayAggExpr.of(projection)),
    ]);

    const runtime = runtimeAdapter.lower(ast, { contract });
    const control = controlAdapter.lower(ast, { contract });

    // This descriptor's projection is the identity, so the SQL is unchanged —
    // which is the point: a codec whose canonical JSON is its stored form
    // renders as itself, and the renderer still had to ask to find that out.
    // The call count is what says it asked, once per entry, on both paths.
    expect(runtime.sql).toBe(
      `SELECT json_build_object('value', "records"."document") AS "object", json_agg("records"."document") AS "array" FROM "records"`,
    );
    expect(control).toEqual(runtime);
    expect(projectionCalls).toBe(4);
  });
});

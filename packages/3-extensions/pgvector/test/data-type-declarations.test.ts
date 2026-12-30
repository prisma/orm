import {
  isSqlDataType,
  renderSqlCatalogText,
  renderSqlTypeName,
  resolveReportedSqlType as resolveReported,
  type SqlDataType,
  sqlBaseName,
  sqlDataType,
} from '@internal/sql-contract/data-type';
import { findSqlDataTypeCollision } from '@internal/sql-contract/family-wiring';
import type { ReportedSqlType } from '@internal/sql-schema-ir/types';
import { describe, expect, it } from 'vitest';
import { pgVectorDescriptor } from '../src/core/codecs';
import { pgvectorPackMeta } from '../src/core/descriptor-meta';

/** resolveReportedSqlType, with each resolved data type named by its id for the expectations. */
const resolveReportedSqlType = (...args: Parameters<typeof resolveReported>) => {
  const resolved = resolveReported(...args);
  return resolved && { dataType: resolved.dataType.id, typeParams: resolved.typeParams };
};

const invalidParams = expect.objectContaining({ code: 'CONTRACT.TYPE_PARAMS_INVALID' });

function reported(text: string): ReportedSqlType {
  return { text, kind: undefined, schema: undefined, name: undefined };
}

function vectorType(): SqlDataType {
  const [type] = pgvectorPackMeta.dataTypes;
  if (type === undefined || !isSqlDataType(type)) {
    throw new Error('pgvector registers no SQL data type');
  }
  return type;
}

describe('the pgvector data type declaration', () => {
  it('registers exactly this data type', () => {
    expect(pgvectorPackMeta.dataTypes.map((type) => type.id)).toEqual(['pgvector/vector']);
  });

  it('declares its texts and claims no kind', () => {
    expect(vectorType().sql.texts).toEqual([
      { text: 'vector', written: true, catalog: true },
      { text: 'vector({length})', written: true, catalog: true },
    ]);
    expect(vectorType().sql.claimsKind).toBeUndefined();
  });

  it('writes and reports the length', () => {
    expect(renderSqlTypeName(vectorType(), { length: 1536 })).toBe('vector(1536)');
    expect(renderSqlCatalogText(vectorType(), { length: 1536 })).toBe('vector(1536)');
  });

  it('writes and reports an unspecified length', () => {
    expect(renderSqlTypeName(vectorType(), {})).toBe('vector');
    expect(renderSqlCatalogText(vectorType(), {})).toBe('vector');
  });

  it('has the base name vector', () => {
    expect(sqlBaseName(vectorType(), { length: 3 })).toBe('vector');
    expect(sqlBaseName(vectorType(), {})).toBe('vector');
  });

  it('reads a reported vector back with its length', () => {
    const dataTypes = pgvectorPackMeta.dataTypes;
    expect(resolveReportedSqlType(reported('vector(1536)'), dataTypes)).toEqual({
      dataType: 'pgvector/vector',
      typeParams: { length: 1536 },
    });
    expect(resolveReportedSqlType(reported('VECTOR( 3 )'), dataTypes)).toEqual({
      dataType: 'pgvector/vector',
      typeParams: { length: 3 },
    });
    expect(resolveReportedSqlType(reported('vector'), dataTypes)).toEqual({
      dataType: 'pgvector/vector',
      typeParams: {},
    });
    expect(resolveReportedSqlType(reported('vector(16001)'), dataTypes)).toBeUndefined();
  });

  it.each([[1], [16000]])('accepts a length of %s', (length) => {
    expect(renderSqlTypeName(vectorType(), { length })).toBe(`vector(${length})`);
  });

  it.each([[{ length: 0 }], [{ length: 16001 }], [{ length: 1.5 }]])('refuses %j', (params) => {
    expect(() => renderSqlTypeName(vectorType(), params)).toThrow(invalidParams);
  });

  it('normalizes to itself', () => {
    const { normalize } = vectorType().sql;
    expect(normalize(normalize({ length: 3 }))).toEqual({ length: 3 });
  });

  it('is the parameter schema of the vector codec', () => {
    expect(pgVectorDescriptor.dataType).toBe(vectorType().id);
    expect(pgVectorDescriptor.paramsSchema).toBe(vectorType().params);
  });
});

describe('the pgvector type constructor', () => {
  it('is the one contract infer prints for its data type', () => {
    expect(pgvectorPackMeta.authoring.type.pgvector.Vector).toHaveProperty('inferred', true);
  });
});

describe('the pgvector data type beside a type named vector in another schema', () => {
  const pdbVector = sqlDataType('pdb/vector', {
    read: (json) => json,
    texts: [{ text: 'pdb.vector', written: true, catalog: true }],
  });

  it('does not collide with a type whose text names its schema', () => {
    expect(findSqlDataTypeCollision([vectorType(), pdbVector])).toBeUndefined();
  });

  it('claims only the type that is not in that schema, however the database reports the two', () => {
    const claimant = (text: string, schema: string) =>
      resolveReportedSqlType(
        {
          text,
          qualifiedText: `${schema}.vector`,
          kind: undefined,
          schema,
          name: 'vector',
        },
        [vectorType(), pdbVector],
      )?.dataType;
    expect({
      pgvector: claimant('vector', 'public'),
      pgvectorInExtensions: claimant('vector', 'extensions'),
      pdbWithSchema: claimant('pdb.vector', 'pdb'),
      pdbWithoutSchema: claimant('vector', 'pdb'),
      upperCaseSchema: claimant('vector', '"PDB"'),
    }).toEqual({
      pgvector: 'pgvector/vector',
      pgvectorInExtensions: 'pgvector/vector',
      pdbWithSchema: 'pdb/vector',
      pdbWithoutSchema: 'pdb/vector',
      upperCaseSchema: 'pgvector/vector',
    });
  });

  it('does not claim a type the database reports with its schema', () => {
    expect(
      resolveReportedSqlType(
        {
          text: 'pdb.vector',
          qualifiedText: 'pdb.vector',
          kind: undefined,
          schema: 'pdb',
          name: 'vector',
        },
        [vectorType()],
      ),
    ).toBeUndefined();
  });
});

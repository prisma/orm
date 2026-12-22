import {
  buildOperation,
  codecOf,
  type Expression,
  returnsNullOnNullInput,
  toExpr,
} from '@internal/sql-relational-core/expression';
import type { CodecTypes } from '../types/codec-types';
import type { QueryOperationTypes, QueryOperationTypesForCodecs } from '../types/operation-types';
import { postgisAggregateDescriptors } from './aggregates';
import { postgisAuthoringTypes } from './authoring';
import { POSTGIS_GEOMETRY_CODEC_ID } from './constants';
import { postgisDataTypes } from './data-types';
import { moduleBase } from './module-base';
import { postgisCodecRegistry } from './registry';

const geometryRef = { codecId: POSTGIS_GEOMETRY_CODEC_ID } as const;
const float8Ref = { codecId: 'pg/float8@1' } as const;
const int4Ref = { codecId: 'pg/int4@1' } as const;
const FLOAT8 = 'pg/float8@1' as const;
const BOOL = 'pg/bool@1' as const;

type Result<CodecId extends string, Nullable extends boolean> = {
  readonly codecId: CodecId;
  readonly nullable: Nullable;
};

type GeometryOperation<R extends Result<string, boolean>> = {
  readonly self: typeof geometryRef;
  readonly impl: (...args: unknown[]) => Expression<R>;
};

type CodecTypesBase = Record<string, { readonly input: unknown; readonly output: unknown }>;

/** An operation on a geometry: `self` and every further geometry argument take the receiver's codec, so a GeoJSON value encodes as the column does; the other arguments take the codecs listed. */
function geometryOperation<R extends Result<string, boolean>>(
  method: string,
  template: string,
  returns: (operands: readonly unknown[]) => R,
  geometryArgs: number,
  otherArgs: readonly { readonly codecId: string }[],
): GeometryOperation<R> {
  return {
    self: geometryRef,
    impl: (...args: unknown[]) => {
      const [self, ...rest] = args;
      const selfCodec = codecOf(self) ?? geometryRef;
      return buildOperation({
        method,
        args: [
          toExpr(self, selfCodec),
          ...rest.map((arg, index) =>
            toExpr(arg, index < geometryArgs ? selfCodec : otherArgs[index - geometryArgs]),
          ),
        ],
        returns: returns(args),
        lowering: { targetFamily: 'sql', template },
      });
    },
  };
}

/** An operation on a geometry that is null when one of its arguments is. */
function onGeometry<CodecId extends string>(
  method: string,
  template: string,
  codecId: CodecId,
  geometryArgs: number,
  ...otherArgs: readonly { readonly codecId: string }[]
): GeometryOperation<Result<CodecId, never>> {
  return geometryOperation(
    method,
    template,
    (operands) => returnsNullOnNullInput(codecId, operands),
    geometryArgs,
    otherArgs,
  );
}

/** A distance, which is null for an empty geometry as well as for a null one. */
function geometryDistance(
  method: string,
  template: string,
): GeometryOperation<Result<typeof FLOAT8, true>> {
  return geometryOperation(method, template, () => ({ codecId: FLOAT8, nullable: true }), 1, []);
}

const stMakePoint = (x: unknown, y: unknown, srid?: unknown) =>
  buildOperation({
    method: 'stMakePoint',
    args: [
      toExpr(x, float8Ref),
      toExpr(y, float8Ref),
      ...(srid === undefined ? [] : [toExpr(srid, int4Ref)]),
    ],
    returns: returnsNullOnNullInput(POSTGIS_GEOMETRY_CODEC_ID, [x, y, srid]),
    lowering: {
      targetFamily: 'sql',
      template:
        srid === undefined
          ? 'ST_MakePoint({{self}}, {{arg0}})'
          : 'ST_SetSRID(ST_MakePoint({{self}}, {{arg0}}), {{arg1}})',
    },
  });

const stMakeEnvelope = (
  xmin: unknown,
  ymin: unknown,
  xmax: unknown,
  ymax: unknown,
  srid: unknown,
) =>
  buildOperation({
    method: 'stMakeEnvelope',
    args: [
      toExpr(xmin, float8Ref),
      toExpr(ymin, float8Ref),
      toExpr(xmax, float8Ref),
      toExpr(ymax, float8Ref),
      toExpr(srid, int4Ref),
    ],
    returns: returnsNullOnNullInput(POSTGIS_GEOMETRY_CODEC_ID, [xmin, ymin, xmax, ymax, srid]),
    lowering: {
      targetFamily: 'sql',
      template: 'ST_MakeEnvelope({{self}}, {{arg0}}, {{arg1}}, {{arg2}}, {{arg3}})',
    },
  });

/**
 * The PostGIS query operations. Each lowers to a template the SQL renderer fills in: `{{self}}` is the receiver, or the first argument of an operation with no receiver, and `{{argN}}` the further arguments.
 *
 * The metre operations cast both sides to `geography`, so an index on `(("location")::geography)` serves them.
 */
export function postgisQueryOperations<CT extends CodecTypesBase>(): QueryOperationTypes<CT> {
  return {
    stDistance: geometryDistance('stDistance', '(({{self}}) <-> ({{arg0}}))'),
    stDistanceSphere: geometryDistance('stDistanceSphere', 'ST_DistanceSphere({{self}}, {{arg0}})'),
    stDwithin: onGeometry(
      'stDwithin',
      'ST_DWithin({{self}}, {{arg0}}, {{arg1}})',
      BOOL,
      1,
      float8Ref,
    ),
    stContains: onGeometry('stContains', 'ST_Contains({{self}}, {{arg0}})', BOOL, 1),
    stWithin: onGeometry('stWithin', 'ST_Within({{self}}, {{arg0}})', BOOL, 1),
    stIntersects: onGeometry('stIntersects', 'ST_Intersects({{self}}, {{arg0}})', BOOL, 1),
    stIntersectsBbox: onGeometry('stIntersectsBbox', '(({{self}}) && ({{arg0}}))', BOOL, 1),

    stMakePoint: { impl: stMakePoint },
    stMakeEnvelope: { impl: stMakeEnvelope },
    stSetSrid: onGeometry(
      'stSetSrid',
      'ST_SetSRID({{self}}, {{arg0}})',
      POSTGIS_GEOMETRY_CODEC_ID,
      0,
      int4Ref,
    ),
    stTransform: onGeometry(
      'stTransform',
      'ST_Transform({{self}}, ({{arg0}})::int4)',
      POSTGIS_GEOMETRY_CODEC_ID,
      0,
      int4Ref,
    ),

    stArea: onGeometry('stArea', 'ST_Area({{self}})', FLOAT8, 0),
    stLength: onGeometry('stLength', 'ST_Length({{self}})', FLOAT8, 0),
    stPerimeter: onGeometry('stPerimeter', 'ST_Perimeter({{self}})', FLOAT8, 0),

    stDistanceMeters: geometryDistance(
      'stDistanceMeters',
      'ST_Distance(({{self}})::geography, ({{arg0}})::geography)',
    ),
    stDwithinMeters: onGeometry(
      'stDwithinMeters',
      'ST_DWithin(({{self}})::geography, ({{arg0}})::geography, {{arg1}})',
      BOOL,
      1,
      float8Ref,
    ),

    stCovers: onGeometry('stCovers', 'ST_Covers({{self}}, {{arg0}})', BOOL, 1),
    stCoveredBy: onGeometry('stCoveredBy', 'ST_CoveredBy({{self}}, {{arg0}})', BOOL, 1),
    stTouches: onGeometry('stTouches', 'ST_Touches({{self}}, {{arg0}})', BOOL, 1),
    stCrosses: onGeometry('stCrosses', 'ST_Crosses({{self}}, {{arg0}})', BOOL, 1),
    stOverlaps: onGeometry('stOverlaps', 'ST_Overlaps({{self}}, {{arg0}})', BOOL, 1),
    stDisjoint: onGeometry('stDisjoint', 'ST_Disjoint({{self}}, {{arg0}})', BOOL, 1),
    stEquals: onGeometry('stEquals', 'ST_Equals({{self}}, {{arg0}})', BOOL, 1),

    stBuffer: onGeometry(
      'stBuffer',
      'ST_Buffer({{self}}, {{arg0}})',
      POSTGIS_GEOMETRY_CODEC_ID,
      0,
      float8Ref,
    ),
    stCentroid: onGeometry('stCentroid', 'ST_Centroid({{self}})', POSTGIS_GEOMETRY_CODEC_ID, 0),
  };
}

const postgisPackMetaBase = {
  kind: 'extension',
  id: 'postgis',
  familyId: 'sql',
  targetId: 'postgres',
  version: '0.0.1',
  authoring: {
    type: postgisAuthoringTypes,
  },
  dataTypes: postgisDataTypes,
  types: {
    aggregateDescriptors: postgisAggregateDescriptors,
    codecTypes: {
      codecDescriptors: Array.from(postgisCodecRegistry.values()),
      import: {
        package: `${moduleBase}/codec-types`,
        named: 'CodecTypes',
        alias: 'PostgisTypes',
      },
    },
    queryOperationTypes: {
      import: {
        package: `${moduleBase}/operation-types`,
        named: 'QueryOperationTypes',
        alias: 'PostgisQueryOperationTypes',
      },
    },
  },
} as const;

export const postgisPackMeta: typeof postgisPackMetaBase & {
  readonly __codecTypes?: CodecTypes;
  readonly __queryOperationTypes?: QueryOperationTypesForCodecs;
} = postgisPackMetaBase;

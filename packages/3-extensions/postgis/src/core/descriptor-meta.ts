import {
  buildOperation,
  codecOf,
  type Expression,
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
const returnsFloat8 = { codecId: 'pg/float8@1', nullable: false } as const;
const returnsBool = { codecId: 'pg/bool@1', nullable: false } as const;
const returnsGeometry = { codecId: POSTGIS_GEOMETRY_CODEC_ID, nullable: false } as const;

type Returns = typeof returnsFloat8 | typeof returnsBool | typeof returnsGeometry;

type CodecTypesBase = Record<string, { readonly input: unknown; readonly output: unknown }>;

/** An operation on a geometry: `self` and every further geometry argument take the receiver's codec, so a GeoJSON value encodes as the column does; the other arguments take the codecs listed. */
function onGeometry<R extends Returns>(
  method: string,
  template: string,
  returns: R,
  geometryArgs: number,
  ...otherArgs: readonly { readonly codecId: string }[]
): { readonly self: typeof geometryRef; readonly impl: (...args: unknown[]) => Expression<R> } {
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
        returns,
        lowering: { targetFamily: 'sql', template },
      });
    },
  };
}

const makePoint = (x: unknown, y: unknown, srid?: unknown) =>
  buildOperation({
    method: 'makePoint',
    args: [
      toExpr(x, float8Ref),
      toExpr(y, float8Ref),
      ...(srid === undefined ? [] : [toExpr(srid, int4Ref)]),
    ],
    returns: returnsGeometry,
    lowering: {
      targetFamily: 'sql',
      template:
        srid === undefined
          ? 'ST_MakePoint({{self}}, {{arg0}})'
          : 'ST_SetSRID(ST_MakePoint({{self}}, {{arg0}}), {{arg1}})',
    },
  });

const makeEnvelope = (xmin: unknown, ymin: unknown, xmax: unknown, ymax: unknown, srid: unknown) =>
  buildOperation({
    method: 'makeEnvelope',
    args: [
      toExpr(xmin, float8Ref),
      toExpr(ymin, float8Ref),
      toExpr(xmax, float8Ref),
      toExpr(ymax, float8Ref),
      toExpr(srid, int4Ref),
    ],
    returns: returnsGeometry,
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
    distance: onGeometry('distance', 'ST_Distance({{self}}, {{arg0}})', returnsFloat8, 1),
    distanceSphere: onGeometry(
      'distanceSphere',
      'ST_DistanceSphere({{self}}, {{arg0}})',
      returnsFloat8,
      1,
    ),
    dwithin: onGeometry(
      'dwithin',
      'ST_DWithin({{self}}, {{arg0}}, {{arg1}})',
      returnsBool,
      1,
      float8Ref,
    ),
    contains: onGeometry('contains', 'ST_Contains({{self}}, {{arg0}})', returnsBool, 1),
    within: onGeometry('within', 'ST_Within({{self}}, {{arg0}})', returnsBool, 1),
    intersects: onGeometry('intersects', 'ST_Intersects({{self}}, {{arg0}})', returnsBool, 1),
    intersectsBbox: onGeometry('intersectsBbox', '({{self}} && {{arg0}})', returnsBool, 1),

    makePoint: { impl: makePoint },
    makeEnvelope: { impl: makeEnvelope },
    setSrid: onGeometry('setSrid', 'ST_SetSRID({{self}}, {{arg0}})', returnsGeometry, 0, int4Ref),
    transform: onGeometry(
      'transform',
      'ST_Transform({{self}}, ({{arg0}})::int4)',
      returnsGeometry,
      0,
      int4Ref,
    ),

    area: onGeometry('area', 'ST_Area({{self}})', returnsFloat8, 0),
    length: onGeometry('length', 'ST_Length({{self}})', returnsFloat8, 0),
    perimeter: onGeometry('perimeter', 'ST_Perimeter({{self}})', returnsFloat8, 0),

    distanceMeters: onGeometry(
      'distanceMeters',
      'ST_Distance(({{self}})::geography, ({{arg0}})::geography)',
      returnsFloat8,
      1,
    ),
    dwithinMeters: onGeometry(
      'dwithinMeters',
      'ST_DWithin(({{self}})::geography, ({{arg0}})::geography, {{arg1}})',
      returnsBool,
      1,
      float8Ref,
    ),

    covers: onGeometry('covers', 'ST_Covers({{self}}, {{arg0}})', returnsBool, 1),
    coveredBy: onGeometry('coveredBy', 'ST_CoveredBy({{self}}, {{arg0}})', returnsBool, 1),
    touches: onGeometry('touches', 'ST_Touches({{self}}, {{arg0}})', returnsBool, 1),
    crosses: onGeometry('crosses', 'ST_Crosses({{self}}, {{arg0}})', returnsBool, 1),
    overlaps: onGeometry('overlaps', 'ST_Overlaps({{self}}, {{arg0}})', returnsBool, 1),
    disjoint: onGeometry('disjoint', 'ST_Disjoint({{self}}, {{arg0}})', returnsBool, 1),
    equals: onGeometry('equals', 'ST_Equals({{self}}, {{arg0}})', returnsBool, 1),

    buffer: onGeometry('buffer', 'ST_Buffer({{self}}, {{arg0}})', returnsGeometry, 0, float8Ref),
    centroid: onGeometry('centroid', 'ST_Centroid({{self}})', returnsGeometry, 0),

    knnDistance: onGeometry('knnDistance', '({{self}} <-> {{arg0}})', returnsFloat8, 1),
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

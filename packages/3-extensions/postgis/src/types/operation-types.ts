import type {
  QueryOperationTypesFunction,
  SqlQueryOperationTypes,
} from '@internal/sql-contract/types';
import type { CodecExpression, Expression } from '@internal/sql-relational-core/expression';

type CodecTypesBase = Record<string, { readonly input: unknown; readonly output: unknown }>;

/**
 * The signatures of the PostGIS query operations, which the emitted `contract.d.ts` names so the query builder and the ORM client offer them on `geometry` fields and in `fns`. `makePoint` and `makeEnvelope` apply to no field and are called as `fns.makePoint(...)` and `fns.makeEnvelope(...)`.
 */

type GeometrySelf = { readonly codecId: 'pg/geometry@1' };

export type OperationTypes = {
  readonly 'pg/geometry@1': {
    readonly distance: { readonly self: GeometrySelf };
    readonly distanceSphere: { readonly self: GeometrySelf };
    readonly dwithin: { readonly self: GeometrySelf };
    readonly contains: { readonly self: GeometrySelf };
    readonly within: { readonly self: GeometrySelf };
    readonly intersects: { readonly self: GeometrySelf };
    readonly intersectsBbox: { readonly self: GeometrySelf };
    readonly setSrid: { readonly self: GeometrySelf };
    readonly transform: { readonly self: GeometrySelf };
    readonly area: { readonly self: GeometrySelf };
    readonly length: { readonly self: GeometrySelf };
    readonly perimeter: { readonly self: GeometrySelf };
    readonly distanceMeters: { readonly self: GeometrySelf };
    readonly dwithinMeters: { readonly self: GeometrySelf };
    readonly covers: { readonly self: GeometrySelf };
    readonly coveredBy: { readonly self: GeometrySelf };
    readonly touches: { readonly self: GeometrySelf };
    readonly crosses: { readonly self: GeometrySelf };
    readonly overlaps: { readonly self: GeometrySelf };
    readonly disjoint: { readonly self: GeometrySelf };
    readonly equals: { readonly self: GeometrySelf };
    readonly buffer: { readonly self: GeometrySelf };
    readonly centroid: { readonly self: GeometrySelf };
    readonly knnDistance: { readonly self: GeometrySelf };
  };
};

type Float8 = Expression<{ codecId: 'pg/float8@1'; nullable: false }>;
type Bool = Expression<{ codecId: 'pg/bool@1'; nullable: false }>;
type GeometryResult = Expression<{ codecId: 'pg/geometry@1'; nullable: false }>;

type GeometryArgument<CT extends CodecTypesBase> = CodecExpression<'pg/geometry@1', boolean, CT>;
type Float8Argument<CT extends CodecTypesBase> = CodecExpression<'pg/float8@1', boolean, CT>;
type Int4Argument<CT extends CodecTypesBase> = CodecExpression<'pg/int4@1', boolean, CT>;

type Unary<CT extends CodecTypesBase, Result> = {
  readonly self: GeometrySelf;
  readonly impl: (self: GeometryArgument<CT>) => Result;
};

type Binary<CT extends CodecTypesBase, Result> = {
  readonly self: GeometrySelf;
  readonly impl: (self: GeometryArgument<CT>, other: GeometryArgument<CT>) => Result;
};

type WithDistance<CT extends CodecTypesBase> = {
  readonly self: GeometrySelf;
  readonly impl: (
    self: GeometryArgument<CT>,
    other: GeometryArgument<CT>,
    distance: Float8Argument<CT>,
  ) => Bool;
};

type WithSrid<CT extends CodecTypesBase> = {
  readonly self: GeometrySelf;
  readonly impl: (self: GeometryArgument<CT>, srid: Int4Argument<CT>) => GeometryResult;
};

export type QueryOperationTypes<CT extends CodecTypesBase> = SqlQueryOperationTypes<
  CT,
  {
    readonly distance: Binary<CT, Float8>;
    readonly distanceSphere: Binary<CT, Float8>;
    readonly dwithin: WithDistance<CT>;
    readonly contains: Binary<CT, Bool>;
    readonly within: Binary<CT, Bool>;
    readonly intersects: Binary<CT, Bool>;
    readonly intersectsBbox: Binary<CT, Bool>;
    readonly makePoint: {
      readonly impl: (
        x: Float8Argument<CT>,
        y: Float8Argument<CT>,
        srid?: Int4Argument<CT>,
      ) => GeometryResult;
    };
    readonly makeEnvelope: {
      readonly impl: (
        xmin: Float8Argument<CT>,
        ymin: Float8Argument<CT>,
        xmax: Float8Argument<CT>,
        ymax: Float8Argument<CT>,
        srid: Int4Argument<CT>,
      ) => GeometryResult;
    };
    readonly setSrid: WithSrid<CT>;
    readonly transform: WithSrid<CT>;
    readonly area: Unary<CT, Float8>;
    readonly length: Unary<CT, Float8>;
    readonly perimeter: Unary<CT, Float8>;
    readonly distanceMeters: Binary<CT, Float8>;
    readonly dwithinMeters: WithDistance<CT>;
    readonly covers: Binary<CT, Bool>;
    readonly coveredBy: Binary<CT, Bool>;
    readonly touches: Binary<CT, Bool>;
    readonly crosses: Binary<CT, Bool>;
    readonly overlaps: Binary<CT, Bool>;
    readonly disjoint: Binary<CT, Bool>;
    readonly equals: Binary<CT, Bool>;
    readonly buffer: {
      readonly self: GeometrySelf;
      readonly impl: (self: GeometryArgument<CT>, radius: Float8Argument<CT>) => GeometryResult;
    };
    readonly centroid: Unary<CT, GeometryResult>;
    readonly knnDistance: Binary<CT, Float8>;
  }
>;

/** {@link QueryOperationTypes} as a function of the contract's codec types, for a contract written in TypeScript. */
export interface QueryOperationTypesForCodecs extends QueryOperationTypesFunction {
  readonly queryOperationTypes: QueryOperationTypes<this['codecTypes']>;
}

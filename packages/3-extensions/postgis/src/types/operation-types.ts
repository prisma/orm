import type { QueryOperationTypesFunction } from '@internal/sql-contract/types';
import type { CodecExpression, Expression } from '@internal/sql-relational-core/expression';

type CodecTypesBase = Record<string, { readonly input: unknown; readonly output: unknown }>;

/**
 * The signatures of the PostGIS query operations, which the emitted `contract.d.ts` names so the query builder and the ORM client offer them on `geometry` fields and in `fns`. Each is named after a PostGIS `ST_` function, or takes `st` as a prefix where it adds to one. `stMakePoint` and `stMakeEnvelope` apply to no field, so they are called as `fns.stMakePoint(...)` and `fns.stMakeEnvelope(...)`.
 */

type GeometrySelf = { readonly codecId: 'pg/geometry@1' };

export type OperationTypes = {
  readonly 'pg/geometry@1': {
    readonly stDistance: { readonly self: GeometrySelf };
    readonly stDistanceSphere: { readonly self: GeometrySelf };
    readonly stDwithin: { readonly self: GeometrySelf };
    readonly stContains: { readonly self: GeometrySelf };
    readonly stWithin: { readonly self: GeometrySelf };
    readonly stIntersects: { readonly self: GeometrySelf };
    readonly stIntersectsBbox: { readonly self: GeometrySelf };
    readonly stSetSrid: { readonly self: GeometrySelf };
    readonly stTransform: { readonly self: GeometrySelf };
    readonly stArea: { readonly self: GeometrySelf };
    readonly stLength: { readonly self: GeometrySelf };
    readonly stPerimeter: { readonly self: GeometrySelf };
    readonly stDistanceMeters: { readonly self: GeometrySelf };
    readonly stDwithinMeters: { readonly self: GeometrySelf };
    readonly stCovers: { readonly self: GeometrySelf };
    readonly stCoveredBy: { readonly self: GeometrySelf };
    readonly stTouches: { readonly self: GeometrySelf };
    readonly stCrosses: { readonly self: GeometrySelf };
    readonly stOverlaps: { readonly self: GeometrySelf };
    readonly stDisjoint: { readonly self: GeometrySelf };
    readonly stEquals: { readonly self: GeometrySelf };
    readonly stBuffer: { readonly self: GeometrySelf };
    readonly stCentroid: { readonly self: GeometrySelf };
  };
};

type Unary<CT extends CodecTypesBase, ResultCodecId extends string> = {
  readonly self: GeometrySelf;
  readonly impl: {
    (
      self: CodecExpression<'pg/geometry@1', false, CT>,
    ): Expression<{ codecId: ResultCodecId; nullable: false }>;
    (
      self: CodecExpression<'pg/geometry@1', boolean, CT>,
    ): Expression<{ codecId: ResultCodecId; nullable: true }>;
  };
};

type Binary<CT extends CodecTypesBase, ResultCodecId extends string> = {
  readonly self: GeometrySelf;
  readonly impl: {
    (
      self: CodecExpression<'pg/geometry@1', false, CT>,
      other: CodecExpression<'pg/geometry@1', false, CT>,
    ): Expression<{ codecId: ResultCodecId; nullable: false }>;
    (
      self: CodecExpression<'pg/geometry@1', boolean, CT>,
      other: CodecExpression<'pg/geometry@1', boolean, CT>,
    ): Expression<{ codecId: ResultCodecId; nullable: true }>;
  };
};

/** A distance is null between two geometries that are not null when either is empty, such as `POINT EMPTY`, so its result is always nullable. */
type Distance<CT extends CodecTypesBase> = {
  readonly self: GeometrySelf;
  readonly impl: (
    self: CodecExpression<'pg/geometry@1', boolean, CT>,
    other: CodecExpression<'pg/geometry@1', boolean, CT>,
  ) => Expression<{ codecId: 'pg/float8@1'; nullable: true }>;
};

type WithDistance<CT extends CodecTypesBase> = {
  readonly self: GeometrySelf;
  readonly impl: {
    (
      self: CodecExpression<'pg/geometry@1', false, CT>,
      other: CodecExpression<'pg/geometry@1', false, CT>,
      distance: CodecExpression<'pg/float8@1', false, CT>,
    ): Expression<{ codecId: 'pg/bool@1'; nullable: false }>;
    (
      self: CodecExpression<'pg/geometry@1', boolean, CT>,
      other: CodecExpression<'pg/geometry@1', boolean, CT>,
      distance: CodecExpression<'pg/float8@1', boolean, CT>,
    ): Expression<{ codecId: 'pg/bool@1'; nullable: true }>;
  };
};

type WithSrid<CT extends CodecTypesBase> = {
  readonly self: GeometrySelf;
  readonly impl: {
    (
      self: CodecExpression<'pg/geometry@1', false, CT>,
      srid: CodecExpression<'pg/int4@1', false, CT>,
    ): Expression<{ codecId: 'pg/geometry@1'; nullable: false }>;
    (
      self: CodecExpression<'pg/geometry@1', boolean, CT>,
      srid: CodecExpression<'pg/int4@1', boolean, CT>,
    ): Expression<{ codecId: 'pg/geometry@1'; nullable: true }>;
  };
};

/**
 * The operations, as an object type of its own: a contract that an application exports then names this type once in its emitted declarations, where a type that resolves to another one is written out in full, past the length TypeScript emits.
 *
 * It must stay a type alias. An interface is not assignable to `Record<string, unknown>`, so the contract would silently have none of these operations.
 */
export type QueryOperationTypes<CT extends CodecTypesBase> = {
  readonly stDistance: Distance<CT>;
  readonly stDistanceSphere: Distance<CT>;
  readonly stDwithin: WithDistance<CT>;
  readonly stContains: Binary<CT, 'pg/bool@1'>;
  readonly stWithin: Binary<CT, 'pg/bool@1'>;
  readonly stIntersects: Binary<CT, 'pg/bool@1'>;
  readonly stIntersectsBbox: Binary<CT, 'pg/bool@1'>;
  readonly stMakePoint: {
    readonly impl: {
      (
        x: CodecExpression<'pg/float8@1', false, CT>,
        y: CodecExpression<'pg/float8@1', false, CT>,
        srid?: CodecExpression<'pg/int4@1', false, CT>,
      ): Expression<{ codecId: 'pg/geometry@1'; nullable: false }>;
      (
        x: CodecExpression<'pg/float8@1', boolean, CT>,
        y: CodecExpression<'pg/float8@1', boolean, CT>,
        srid?: CodecExpression<'pg/int4@1', boolean, CT>,
      ): Expression<{ codecId: 'pg/geometry@1'; nullable: true }>;
    };
  };
  readonly stMakeEnvelope: {
    readonly impl: {
      (
        xmin: CodecExpression<'pg/float8@1', false, CT>,
        ymin: CodecExpression<'pg/float8@1', false, CT>,
        xmax: CodecExpression<'pg/float8@1', false, CT>,
        ymax: CodecExpression<'pg/float8@1', false, CT>,
        srid: CodecExpression<'pg/int4@1', false, CT>,
      ): Expression<{ codecId: 'pg/geometry@1'; nullable: false }>;
      (
        xmin: CodecExpression<'pg/float8@1', boolean, CT>,
        ymin: CodecExpression<'pg/float8@1', boolean, CT>,
        xmax: CodecExpression<'pg/float8@1', boolean, CT>,
        ymax: CodecExpression<'pg/float8@1', boolean, CT>,
        srid: CodecExpression<'pg/int4@1', boolean, CT>,
      ): Expression<{ codecId: 'pg/geometry@1'; nullable: true }>;
    };
  };
  readonly stSetSrid: WithSrid<CT>;
  readonly stTransform: WithSrid<CT>;
  readonly stArea: Unary<CT, 'pg/float8@1'>;
  readonly stLength: Unary<CT, 'pg/float8@1'>;
  readonly stPerimeter: Unary<CT, 'pg/float8@1'>;
  readonly stDistanceMeters: Distance<CT>;
  readonly stDwithinMeters: WithDistance<CT>;
  readonly stCovers: Binary<CT, 'pg/bool@1'>;
  readonly stCoveredBy: Binary<CT, 'pg/bool@1'>;
  readonly stTouches: Binary<CT, 'pg/bool@1'>;
  readonly stCrosses: Binary<CT, 'pg/bool@1'>;
  readonly stOverlaps: Binary<CT, 'pg/bool@1'>;
  readonly stDisjoint: Binary<CT, 'pg/bool@1'>;
  readonly stEquals: Binary<CT, 'pg/bool@1'>;
  readonly stBuffer: {
    readonly self: GeometrySelf;
    readonly impl: {
      (
        self: CodecExpression<'pg/geometry@1', false, CT>,
        radius: CodecExpression<'pg/float8@1', false, CT>,
      ): Expression<{ codecId: 'pg/geometry@1'; nullable: false }>;
      (
        self: CodecExpression<'pg/geometry@1', boolean, CT>,
        radius: CodecExpression<'pg/float8@1', boolean, CT>,
      ): Expression<{ codecId: 'pg/geometry@1'; nullable: true }>;
    };
  };
  readonly stCentroid: Unary<CT, 'pg/geometry@1'>;
};

/** {@link QueryOperationTypes} as a function of the contract's codec types, for a contract written in TypeScript. */
export interface QueryOperationTypesForCodecs extends QueryOperationTypesFunction {
  readonly queryOperationTypes: QueryOperationTypes<this['codecTypes']>;
}

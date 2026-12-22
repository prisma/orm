import type { QueryOperationTypesFunction } from '@internal/sql-contract/types';
import type { CodecExpression, Expression } from '@internal/sql-relational-core/expression';

type CodecTypesBase = Record<string, { readonly input: unknown; readonly output: unknown }>;

/**
 * The signatures of the PostGIS query operations, which the emitted `contract.d.ts` names so the query builder and the ORM client offer them on `geometry` fields and in `fns`. `postgisMakePoint` and `postgisMakeEnvelope` apply to no field, so they take the package's name as a prefix and are called as `fns.postgisMakePoint(...)` and `fns.postgisMakeEnvelope(...)`.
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
  readonly distance: Distance<CT>;
  readonly distanceSphere: Distance<CT>;
  readonly dwithin: WithDistance<CT>;
  readonly contains: Binary<CT, 'pg/bool@1'>;
  readonly within: Binary<CT, 'pg/bool@1'>;
  readonly intersects: Binary<CT, 'pg/bool@1'>;
  readonly intersectsBbox: Binary<CT, 'pg/bool@1'>;
  readonly postgisMakePoint: {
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
  readonly postgisMakeEnvelope: {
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
  readonly setSrid: WithSrid<CT>;
  readonly transform: WithSrid<CT>;
  readonly area: Unary<CT, 'pg/float8@1'>;
  readonly length: Unary<CT, 'pg/float8@1'>;
  readonly perimeter: Unary<CT, 'pg/float8@1'>;
  readonly distanceMeters: Distance<CT>;
  readonly dwithinMeters: WithDistance<CT>;
  readonly covers: Binary<CT, 'pg/bool@1'>;
  readonly coveredBy: Binary<CT, 'pg/bool@1'>;
  readonly touches: Binary<CT, 'pg/bool@1'>;
  readonly crosses: Binary<CT, 'pg/bool@1'>;
  readonly overlaps: Binary<CT, 'pg/bool@1'>;
  readonly disjoint: Binary<CT, 'pg/bool@1'>;
  readonly equals: Binary<CT, 'pg/bool@1'>;
  readonly buffer: {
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
  readonly centroid: Unary<CT, 'pg/geometry@1'>;
};

/** {@link QueryOperationTypes} as a function of the contract's codec types, for a contract written in TypeScript. */
export interface QueryOperationTypesForCodecs extends QueryOperationTypesFunction {
  readonly queryOperationTypes: QueryOperationTypes<this['codecTypes']>;
}

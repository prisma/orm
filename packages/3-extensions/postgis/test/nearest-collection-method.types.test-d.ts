import { describe, expectTypeOf, test } from 'vitest';
import type { Geometry } from '../src/core/geojson';
import type { NearestOptions, PostgisNearestMethods } from '../src/core/nearest-collection-method';

type GeometryField = {
  readonly nullable: false;
  readonly type: { readonly kind: 'scalar'; readonly codecId: 'pg/geometry@1' };
};

type MethodsFor<Fields extends object> = (PostgisNearestMethods & {
  readonly model: {
    readonly target: 'postgres';
    readonly name: 'Place';
    readonly fields: Fields;
    readonly relations: Record<never, never>;
    readonly table: { readonly columns: Record<never, never>; readonly indexes: readonly [] };
  };
})['methods'];

describe('the PostGIS nearest collection methods', () => {
  test('are one per geometry field that is not a list, taking a geometry and options, ordering only', () => {
    expectTypeOf<
      MethodsFor<{
        readonly id: {
          readonly nullable: false;
          readonly type: { readonly kind: 'scalar'; readonly codecId: 'pg/int4@1' };
        };
        readonly location: GeometryField;
        readonly route: GeometryField & { readonly many: { readonly elementNullable: false } };
      }>
    >().toEqualTypeOf<{
      readonly location_nearest: {
        readonly parameters: readonly [
          geometry: Geometry,
          maxDistanceOrOptions?: number | NearestOptions,
        ];
        readonly filters: false;
        readonly orders: true;
      };
    }>();
  });
});

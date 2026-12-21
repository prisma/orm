import type {
  CollectionMethodBody,
  CollectionMethodContribution,
  CollectionMethodContributionId,
  CollectionMethodContributionType,
  CollectionMethodModelType,
} from '@internal/sql-relational-core/collection-methods';
import { blindCast } from '@internal/utils/casts';
import { InvariantError } from '@internal/utils/invariant-error';
import { POSTGIS_GEOMETRY_CODEC_ID } from './constants';
import type { Geometry } from './geojson';

type GeometryFieldNames<Fields> = {
  [Name in keyof Fields]: Fields[Name] extends { readonly many: object }
    ? never
    : Fields[Name] extends { readonly type: { readonly codecId: typeof POSTGIS_GEOMETRY_CODEC_ID } }
      ? Name
      : never;
}[keyof Fields];

/** Options of `<field>_nearest`. */
export interface NearestOptions {
  /** Keep only the rows within this distance, inclusive, in the units of the column's SRID: degrees for SRID 4326. For metres, filter with `dwithinMeters`. */
  readonly maxDistance?: number;
}

type NearestMethodTable<Model extends CollectionMethodModelType> = {
  readonly [Name in GeometryFieldNames<Model['fields']> & string as `${Name}_nearest`]: {
    readonly parameters: readonly [geometry: Geometry, options?: NearestOptions];
    readonly filters: false;
    readonly orders: true;
  };
};

/** One method for each geometry field of a model, named `<field>_nearest`: the rows nearest to a geometry, nearest first, ordered by the `<->` operator so a GiST index on the field serves the order. With `maxDistance` it keeps only the rows within that distance, through `ST_DWithin`. Without it, it only orders, so rows whose field is null come back too, last. */
export interface PostgisNearestMethods extends CollectionMethodContributionType {
  readonly methods: NearestMethodTable<this['model']>;
}

declare module '@internal/sql-relational-core/collection-methods' {
  interface CollectionMethodRegistry {
    readonly 'postgis/nearest': PostgisNearestMethods;
  }
}

interface GeometryField {
  knnDistance(geometry: Geometry): { asc(): unknown };
  dwithin(geometry: Geometry, distance: number): unknown;
}

function geometryField(model: unknown, field: string): GeometryField {
  const accessor = blindCast<
    Readonly<Record<string, GeometryField>>,
    'a geometry field of the ORM model accessor has the PostGIS operations'
  >(model)[field];
  if (accessor === undefined) {
    throw new InvariantError(`The model accessor has no geometry field "${field}".`);
  }
  return accessor;
}

function nearestMethod(field: string): CollectionMethodBody {
  return (collection, ...args) => {
    const [geometry, options] = blindCast<
      readonly [Geometry, NearestOptions | undefined],
      'the type half declares a geometry and optional options'
    >(args);
    const ordered = collection.orderBy((model) =>
      geometryField(model, field).knnDistance(geometry).asc(),
    );
    const maxDistance = options?.maxDistance;
    return maxDistance === undefined
      ? ordered
      : ordered.where((model) => geometryField(model, field).dwithin(geometry, maxDistance));
  };
}

/** The run-time half of `PostgisNearestMethods`. */
export const postgisNearestMethods: CollectionMethodContribution = {
  id: 'postgis/nearest' satisfies CollectionMethodContributionId,
  methodsFor: (model) =>
    Object.fromEntries(
      Object.entries(model.fields).flatMap(([name, field]) =>
        !field.many &&
        field.type.kind === 'scalar' &&
        field.type.codecId === POSTGIS_GEOMETRY_CODEC_ID
          ? [[`${name}_nearest`, nearestMethod(name)]]
          : [],
      ),
    ),
};

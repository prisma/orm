import type {
  CollectionMethodBody,
  CollectionMethodContribution,
  CollectionMethodContributionId,
  CollectionMethodContributionType,
  CollectionMethodModelType,
} from '@internal/sql-relational-core/collection-methods';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { InvariantError } from '@internal/utils/invariant-error';
import { POSTGIS_GEOMETRY_CODEC_ID } from './constants';
import { postgisError } from './errors';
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
  /** Keep only the rows within this distance, inclusive, in the units of the column's SRID: degrees for SRID 4326. For metres, filter with `stDwithinMeters`. */
  readonly maxDistance?: number;
}

type NearestMethodTable<Model extends CollectionMethodModelType> = {
  readonly [Name in GeometryFieldNames<Model['fields']> & string as `${Name}_nearest`]: {
    readonly parameters: readonly [
      geometry: Geometry,
      maxDistanceOrOptions?: number | NearestOptions,
    ];
    readonly filters: false;
    readonly orders: true;
  };
};

/** One method for each geometry field of a model, named `<field>_nearest`: the rows nearest to a geometry, nearest first, ordered by `stDistance`, the `<->` operator, so a GiST index on the field serves the order. With `maxDistance` it keeps only the rows within that distance, through `ST_DWithin`. Without it, it only orders, so rows whose field is null come back too, last. */
export interface PostgisNearestMethods extends CollectionMethodContributionType {
  readonly methods: NearestMethodTable<this['model']>;
}

declare module '@internal/sql-relational-core/collection-methods' {
  interface CollectionMethodRegistry {
    readonly 'postgis/nearest': PostgisNearestMethods;
  }
}

interface GeometryField {
  stDistance(geometry: Geometry): { asc(): unknown };
  stDwithin(geometry: Geometry, distance: number): unknown;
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

interface Call {
  readonly model: string;
  readonly method: string;
}

const optionsAdvice = 'Pass maxDistance as a number (Infinity for no limit), or leave it out.';

function invalidOption(
  { model, method }: Call,
  field: string | undefined,
  message: string,
  received: unknown,
) {
  return postgisError('ORM.ARGUMENT_INVALID', `Cannot call ${method} on ${model}: ${message}`, {
    nextActions: [{ kind: 'user-choice', label: optionsAdvice }],
    meta: {
      model,
      method,
      argument: 1,
      ...ifDefined('field', field),
      problem: 'option-invalid',
      received,
    },
  });
}

function undefinedOption({ model, method }: Call, field: string) {
  return postgisError(
    'ORM.ARGUMENT_INVALID',
    `Cannot call ${method} on ${model}: option ${field} is undefined`,
    {
      why: 'An undefined maxDistance would drop the filter and return rows at any distance.',
      nextActions: [
        {
          kind: 'user-choice',
          label: `Leave ${field} out to search without a limit. If the limit may be missing, check it before the call.`,
        },
      ],
      meta: { model, method, argument: 1, field, problem: 'undefined-argument' },
    },
  );
}

function shown(value: unknown): string {
  if (typeof value === 'string') return JSON.stringify(value);
  try {
    return String(value);
  } catch {
    try {
      return Object.prototype.toString.call(value);
    } catch {
      return '[unprintable value]';
    }
  }
}

function checkedMaxDistance(call: Call, field: string | undefined, value: unknown): number {
  if (typeof value !== 'number' || Number.isNaN(value)) {
    throw invalidOption(call, field, `maxDistance ${shown(value)} is not a number`, value);
  }
  if (value < 0) {
    throw invalidOption(call, field, `maxDistance ${value} is negative`, value);
  }
  return value;
}

function isOptions(value: unknown): value is NearestOptions {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function maxDistanceOf(call: Call, maxDistanceOrOptions: unknown): number | undefined {
  if (maxDistanceOrOptions === undefined) return undefined;
  if (typeof maxDistanceOrOptions === 'number') {
    return checkedMaxDistance(call, undefined, maxDistanceOrOptions);
  }
  if (!isOptions(maxDistanceOrOptions)) {
    throw invalidOption(
      call,
      undefined,
      `the second argument ${shown(maxDistanceOrOptions)} is neither a number nor an options object`,
      maxDistanceOrOptions,
    );
  }
  for (const [key, value] of Object.entries(maxDistanceOrOptions)) {
    if (key !== 'maxDistance') {
      throw invalidOption(
        call,
        key,
        `the option ${JSON.stringify(key)} is not "maxDistance"`,
        value,
      );
    }
  }
  if (!('maxDistance' in maxDistanceOrOptions)) return undefined;
  const { maxDistance } = maxDistanceOrOptions;
  if (maxDistance === undefined) throw undefinedOption(call, 'maxDistance');
  return checkedMaxDistance(call, 'maxDistance', maxDistance);
}

function nearestMethod(model: string, field: string): CollectionMethodBody {
  return (collection, ...args) => {
    const [geometry, maxDistanceOrOptions] = blindCast<
      readonly [Geometry, unknown],
      'the type half declares a geometry and an optional distance or options'
    >(args);
    const maxDistance = maxDistanceOf({ model, method: `${field}_nearest` }, maxDistanceOrOptions);
    const ordered = collection.orderBy((row) =>
      geometryField(row, field).stDistance(geometry).asc(),
    );
    return maxDistance === undefined
      ? ordered
      : ordered.where((row) => geometryField(row, field).stDwithin(geometry, maxDistance));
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
          ? [[`${name}_nearest`, nearestMethod(model.name, name)]]
          : [],
      ),
    ),
};

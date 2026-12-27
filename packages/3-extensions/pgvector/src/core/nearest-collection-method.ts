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
import type { Vector } from '../types/codec-types';
import type { VectorDistanceOptions } from '../types/operation-types';
import { VECTOR_CODEC_ID } from './constants';
import { pgVectorError } from './errors';
import { shownValue } from './shown-value';

/** The distance a nearest-neighbour search orders by. `innerProduct` orders by pgvector's negative inner product (`<#>`), so the largest inner product comes first. */
export type NearestDistance = 'cosine' | 'l2' | 'innerProduct' | 'l1';

/** The options of `<field>_nearest`. `maxDistance` bounds the value the search orders by: for `innerProduct`, the negative inner product. */
export interface NearestOptions extends VectorDistanceOptions {
  readonly distance?: NearestDistance;
  readonly maxDistance?: number;
}

type VectorFieldNames<Fields> = {
  [Name in keyof Fields]: Fields[Name] extends { readonly many: object }
    ? never
    : Fields[Name] extends { readonly type: { readonly codecId: typeof VECTOR_CODEC_ID } }
      ? Name
      : never;
}[keyof Fields];

type VectorLength<Field> = Field extends {
  readonly type: { readonly typeParams: { readonly length: infer Length extends number } };
}
  ? Length
  : number;

type NearestMethodTable<Model extends CollectionMethodModelType> = {
  readonly [Name in VectorFieldNames<Model['fields']> & string as `${Name}_nearest`]: {
    readonly parameters: readonly [
      vector: Vector<VectorLength<Model['fields'][Name & keyof Model['fields']]>>,
      maxDistanceOrOptions?: number | NearestOptions,
    ];
    readonly filters: false;
    readonly orders: true;
  };
};

/** One method for each vector field of a model, named `<field>_nearest`: the rows nearest to a vector, nearest first, by cosine distance or the distance the options name, optionally only those within `maxDistance`. Without `maxDistance` it only orders. Rows whose field is null come back last, but only when Postgres does not use a vector index: pgvector does not index null vectors, so a search through the index leaves those rows out. It declares no filter, because it filters only when `maxDistance` is given. */
export interface PgvectorNearestMethods extends CollectionMethodContributionType {
  readonly methods: NearestMethodTable<this['model']>;
}

declare module '@internal/sql-relational-core/collection-methods' {
  interface CollectionMethodRegistry {
    readonly 'pgvector/nearest': PgvectorNearestMethods;
  }
}

interface Distance {
  asc(): unknown;
  lt(limit: number): unknown;
}

const distanceMethods = {
  cosine: 'cosineDistance',
  l2: 'l2Distance',
  innerProduct: 'negativeInnerProduct',
  l1: 'l1Distance',
} as const satisfies Record<NearestDistance, string>;

type DistanceMethod = (typeof distanceMethods)[NearestDistance];

type VectorFields = Readonly<
  Record<
    string,
    Record<DistanceMethod, (vector: readonly number[], options?: VectorDistanceOptions) => Distance>
  >
>;

function isDistance(value: unknown): value is NearestDistance {
  return typeof value === 'string' && Object.hasOwn(distanceMethods, value);
}

interface Call {
  readonly model: string;
  readonly method: string;
}

const optionsAdvice =
  "Pass distance as 'cosine', 'l2', 'innerProduct' or 'l1', precision as 'half', and maxDistance as a number (Infinity for no limit), or leave an option out.";

function invalidOption(
  { model, method }: Call,
  field: string | undefined,
  message: string,
  received: unknown,
) {
  return pgVectorError('ORM.ARGUMENT_INVALID', `Cannot call ${method} on ${model}: ${message}`, {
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

function checkedMaxDistance(
  call: Call,
  field: string | undefined,
  value: unknown,
  distance: NearestDistance,
): number {
  if (typeof value !== 'number' || Number.isNaN(value)) {
    throw invalidOption(call, field, `maxDistance ${shownValue(value)} is not a number`, value);
  }
  if (value < 0 && distance !== 'innerProduct') {
    throw invalidOption(call, field, `maxDistance ${value} is negative, and no distance is`, value);
  }
  return value;
}

function isOptions(value: unknown): value is NearestOptions {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function undefinedOption({ model, method }: Call, field: string) {
  return pgVectorError(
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

interface Search {
  readonly method: DistanceMethod;
  readonly maxDistance: number | undefined;
  readonly options: VectorDistanceOptions | undefined;
}

function searchOf(call: Call, maxDistanceOrOptions: number | NearestOptions | undefined): Search {
  if (maxDistanceOrOptions === undefined) {
    return { method: 'cosineDistance', maxDistance: undefined, options: undefined };
  }
  if (typeof maxDistanceOrOptions === 'number') {
    return {
      method: 'cosineDistance',
      maxDistance: checkedMaxDistance(call, undefined, maxDistanceOrOptions, 'cosine'),
      options: undefined,
    };
  }
  if (!isOptions(maxDistanceOrOptions)) {
    throw invalidOption(
      call,
      undefined,
      `the second argument ${shownValue(maxDistanceOrOptions)} is neither a number nor an options object`,
      maxDistanceOrOptions,
    );
  }
  const { distance = 'cosine', maxDistance, precision } = maxDistanceOrOptions;
  if (!isDistance(distance)) {
    throw invalidOption(
      call,
      'distance',
      `the distance ${shownValue(distance)} is not one of "cosine", "l2", "innerProduct" or "l1"`,
      distance,
    );
  }
  const givenPrecision: unknown = precision;
  if (givenPrecision !== undefined && givenPrecision !== 'half') {
    throw invalidOption(
      call,
      'precision',
      `the precision ${shownValue(givenPrecision)} is not "half"`,
      givenPrecision,
    );
  }
  if (Object.hasOwn(maxDistanceOrOptions, 'maxDistance') && maxDistance === undefined) {
    throw undefinedOption(call, 'maxDistance');
  }
  return {
    method: distanceMethods[distance],
    maxDistance:
      maxDistance === undefined
        ? undefined
        : checkedMaxDistance(call, 'maxDistance', maxDistance, distance),
    options: precision === undefined ? undefined : { precision },
  };
}

function distanceTo(
  model: unknown,
  field: string,
  vector: readonly number[],
  search: Search,
): Distance {
  const accessor = blindCast<
    VectorFields,
    'a vector field of the ORM model accessor has the pgvector distances'
  >(model)[field];
  if (accessor === undefined) {
    throw new InvariantError(`The model accessor has no vector field "${field}".`);
  }
  return accessor[search.method](vector, search.options);
}

function nearestMethod(model: string, field: string): CollectionMethodBody {
  return (collection, ...args) => {
    const [vector, maxDistanceOrOptions] = blindCast<
      readonly [readonly number[], number | NearestOptions | undefined],
      'the type half declares a vector and an optional distance or options'
    >(args);
    const search = searchOf({ model, method: `${field}_nearest` }, maxDistanceOrOptions);
    let shared: Distance | undefined;
    const distance = (model: unknown): Distance => {
      shared ??= distanceTo(model, field, vector, search);
      return shared;
    };
    const ordered = collection.orderBy((model) => distance(model).asc());
    const { maxDistance } = search;
    return maxDistance === undefined
      ? ordered
      : ordered.where((model) => distance(model).lt(maxDistance));
  };
}

/** The run-time half of `PgvectorNearestMethods`. */
export const pgvectorNearestMethods: CollectionMethodContribution = {
  id: 'pgvector/nearest' satisfies CollectionMethodContributionId,
  methodsFor: (model) =>
    Object.fromEntries(
      Object.entries(model.fields).flatMap(([name, field]) =>
        !field.many && field.type.kind === 'scalar' && field.type.codecId === VECTOR_CODEC_ID
          ? [[`${name}_nearest`, nearestMethod(model.name, name)]]
          : [],
      ),
    ),
};

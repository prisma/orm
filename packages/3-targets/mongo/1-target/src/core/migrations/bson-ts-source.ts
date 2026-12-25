import { typescriptScalarText } from '@internal/mongo-value/extended-json';
import {
  type ImportRequirement,
  jsonToTsSource,
  tsArraySource,
  tsObjectSource,
} from '@internal/ts-render';

const BSON_MODULE = '@prisma/orm-mongo/bson';

/** `jsonToTsSource` for a value that can hold BSON values, which it prints as the code that builds them, such as `new ObjectId("…")`. */
export function bsonTsSource(value: unknown): string {
  const scalar = typescriptScalarText(value);
  if (scalar !== undefined) return scalar;
  if (Array.isArray(value)) return tsArraySource(value.map(bsonTsSource));
  if (typeof value !== 'object' || value === null) return jsonToTsSource(value);
  return tsObjectSource(
    Object.entries(value)
      .filter(([, entry]) => entry !== undefined)
      .map(([key, entry]) => [key, bsonTsSource(entry)] as const),
  );
}

/** The imports of the classes that `bsonTsSource` names for `value`. */
export function bsonImports(value: unknown): readonly ImportRequirement[] {
  if (typeof value !== 'object' || value === null) return [];
  const scalar = typescriptScalarText(value);
  if (scalar === undefined) return Object.values(value).flatMap(bsonImports);
  const name = /^(?:new )?([A-Z]\w*)[.(]/.exec(scalar)?.[1];
  const scope: unknown = name === 'Code' ? Reflect.get(value, 'scope') : undefined;
  return [
    ...(name === undefined || name === 'Date'
      ? []
      : [{ moduleSpecifier: BSON_MODULE, symbol: name }]),
    ...bsonImports(scope),
  ];
}

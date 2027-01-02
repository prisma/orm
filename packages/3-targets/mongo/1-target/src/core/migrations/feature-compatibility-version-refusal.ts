import type { AnyMongoDdlCommand } from '@internal/mongo-query-ast/control';
import type { AnyMongoCommand } from '@internal/mongo-query-ast/execution';

type CommandKind = (AnyMongoDdlCommand | AnyMongoCommand)['kind'];

/** An error by which the runner recognises that MongoDB 7.0 refused a command because the server's feature compatibility version is still 6.0. */
interface FeatureCompatibilityVersionRefusal {
  readonly commandKinds: readonly CommandKind[];
  readonly mongoCode: number;
  /** The start of MongoDB's text. Commands of `commandKinds` get it only while the feature compatibility version is below 7.0: with a higher one, about 100 valid and invalid commands on 7.0.3, 7.0.50, 8.0.40 and 9.0.9 never did. */
  readonly textStart: string;
  /** Added to the `why` that the user reads. */
  readonly note?: string;
}

const FEATURE_COMPATIBILITY_VERSION_REFUSALS: readonly FeatureCompatibilityVersionRefusal[] = [
  {
    commandKinds: ['aggregate', 'rawAggregate'],
    mongoCode: 7406100,
    textStart:
      '$out to time-series collections is only supported on FCV greater than or equal to 7.1',
    note: "MongoDB's text names 7.1, but 7.0 is enough.",
  },
  {
    commandKinds: ['createIndex'],
    mongoCode: 67,
    textStart: 'wildcard indexes do not allow compounding',
  },
  {
    commandKinds: ['createIndex'],
    mongoCode: 67,
    textStart: 'A numeric value in a $** index key pattern must be positive',
  },
  {
    // Not `updateMany`: MongoDB refuses an update of a time-series collection with this text whatever the feature compatibility version is.
    commandKinds: ['deleteMany', 'rawDeleteMany'],
    mongoCode: 72,
    textStart:
      'Cannot perform an update or delete on a time-series collection when querying on a field that is not the metaField',
  },
  {
    commandKinds: ['deleteMany', 'rawDeleteMany'],
    mongoCode: 72,
    textStart:
      'Cannot perform a delete with a non-empty query on a time-series collection that does not have a metaField',
  },
  {
    commandKinds: ['createIndex'],
    mongoCode: 72,
    textStart: 'TTL indexes are not supported on time-series collections',
  },
];

/** Explains a refusal caused by a feature compatibility version below 7.0, or returns `undefined` for any other error. The runner may not be allowed to read that version, so this recognises the cause by the error. `innermostCause` is what follows the last ` :: caused by :: ` in MongoDB's message. */
export function featureCompatibilityVersionRefusalWhy(
  commandKind: CommandKind,
  mongoCode: unknown,
  innermostCause: string,
): string | undefined {
  const refusal = FEATURE_COMPATIBILITY_VERSION_REFUSALS.find(
    (known) =>
      known.commandKinds.includes(commandKind) &&
      known.mongoCode === mongoCode &&
      innermostCause.startsWith(known.textStart),
  );
  if (refusal === undefined) return undefined;
  return [
    "MongoDB refused this operation because the server's feature compatibility version is below 7.0. A server that was upgraded from MongoDB 6.0 keeps this setting at 6.0 until an administrator completes the upgrade by raising it.",
    ...(refusal.note === undefined ? [] : [refusal.note]),
  ].join(' ');
}

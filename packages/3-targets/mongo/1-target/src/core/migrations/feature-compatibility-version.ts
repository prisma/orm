import type { AnyMongoDdlCommand } from '@internal/mongo-query-ast/control';
import type { AnyMongoCommand } from '@internal/mongo-query-ast/execution';

type CommandKind = (AnyMongoDdlCommand | AnyMongoCommand)['kind'];

/** A use that MongoDB refuses on a 7.0 server whose feature compatibility version is still 6.0, by the error it gives there. */
interface RefusedUse {
  readonly commands: readonly CommandKind[];
  readonly code: number;
  /** The start of MongoDB's text. On a server whose setting is 7.0, no command of these kinds gets it. */
  readonly text: string;
  readonly note?: string;
}

const REFUSED_USES: readonly RefusedUse[] = [
  {
    commands: ['aggregate', 'rawAggregate'],
    code: 7406100,
    text: '$out to time-series collections is only supported on FCV greater than or equal to 7.1',
    note: "MongoDB's text names 7.1, but 7.0 is enough.",
  },
  { commands: ['createIndex'], code: 67, text: 'wildcard indexes do not allow compounding' },
  {
    commands: ['createIndex'],
    code: 67,
    text: 'A numeric value in a $** index key pattern must be positive',
  },
  {
    // An update of measurements gets the same text on every version.
    commands: ['deleteMany', 'rawDeleteMany'],
    code: 72,
    text: 'Cannot perform an update or delete on a time-series collection when querying on a field that is not the metaField',
  },
  {
    commands: ['deleteMany', 'rawDeleteMany'],
    code: 72,
    text: 'Cannot perform a delete with a non-empty query on a time-series collection that does not have a metaField',
  },
  {
    commands: ['createIndex'],
    code: 72,
    text: 'TTL indexes are not supported on time-series collections',
  },
];

/** Why MongoDB refused the command, when it did so because the server's feature compatibility version is below 7.0, which the runner cannot read. `text` is the innermost cause in MongoDB's message. */
export function featureCompatibilityVersionWhy(
  command: CommandKind,
  code: unknown,
  text: string,
): string | undefined {
  const use = REFUSED_USES.find(
    (refused) =>
      refused.commands.includes(command) && refused.code === code && text.startsWith(refused.text),
  );
  if (use === undefined) return undefined;
  return [
    "This server's feature compatibility version is below 7.0, and MongoDB refuses this there. A server that was upgraded from MongoDB 6.0 keeps 6.0 until an administrator completes the upgrade by raising it.",
    ...(use.note === undefined ? [] : [use.note]),
  ].join(' ');
}

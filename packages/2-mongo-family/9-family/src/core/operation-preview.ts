import type {
  MigrationPlanOperation,
  OperationPreview,
} from '@internal/framework-components/control';
import type {
  AnyMongoDdlCommand,
  CollModCommand,
  CreateCollectionCommand,
  CreateIndexCommand,
  DropCollectionCommand,
  DropIndexCommand,
  MongoDdlCommandVisitor,
  MongoIndexKey,
  RenameCollectionCommand,
} from '@internal/mongo-query-ast/control';
import type { RawUpdateManyCommand } from '@internal/mongo-query-ast/execution';
import { mongoshText } from '@internal/mongo-value/extended-json';
import { fieldRewriteOf } from './field-rewrite';
import { hasStoredValues } from './stored-operation';

function formatKeySpec(keys: ReadonlyArray<MongoIndexKey>): string {
  const entries = keys.map((k) => `${JSON.stringify(k.field)}: ${JSON.stringify(k.direction)}`);
  return `{ ${entries.join(', ')} }`;
}

const COMMAND_META_KEYS = new Set(['kind', 'collection', 'keys']);

type Print = (value: unknown) => string;

function formatOptionEntries(cmd: object, print: Print): string | undefined {
  const parts = Object.entries(cmd)
    .filter(([key, value]) => !COMMAND_META_KEYS.has(key) && value !== undefined)
    .map(([key, value]) => `${key}: ${print(value)}`);
  if (parts.length === 0) return undefined;
  return `{ ${parts.join(', ')} }`;
}

function collectionRef(name: string): string {
  return `db.getCollection(${JSON.stringify(name)})`;
}

class MongoDdlCommandFormatter implements MongoDdlCommandVisitor<string> {
  readonly #print: Print;

  constructor(print: Print) {
    this.#print = print;
  }

  createIndex(cmd: CreateIndexCommand): string {
    const keySpec = formatKeySpec(cmd.keys);
    const opts = formatOptionEntries(cmd, this.#print);
    return opts
      ? `${collectionRef(cmd.collection)}.createIndex(${keySpec}, ${opts})`
      : `${collectionRef(cmd.collection)}.createIndex(${keySpec})`;
  }

  dropIndex(cmd: DropIndexCommand): string {
    return `${collectionRef(cmd.collection)}.dropIndex(${JSON.stringify(cmd.name)})`;
  }

  createCollection(cmd: CreateCollectionCommand): string {
    const opts = formatOptionEntries(cmd, this.#print);
    return opts
      ? `db.createCollection(${JSON.stringify(cmd.collection)}, ${opts})`
      : `db.createCollection(${JSON.stringify(cmd.collection)})`;
  }

  dropCollection(cmd: DropCollectionCommand): string {
    return `${collectionRef(cmd.collection)}.drop()`;
  }

  renameCollection(cmd: RenameCollectionCommand): string {
    return `${collectionRef(cmd.collection)}.renameCollection(${JSON.stringify(cmd.to)})`;
  }

  collMod(cmd: CollModCommand): string {
    const parts: string[] = [`collMod: ${JSON.stringify(cmd.collection)}`];
    for (const [key, value] of Object.entries(cmd)) {
      if (!COMMAND_META_KEYS.has(key) && value !== undefined)
        parts.push(`${key}: ${this.#print(value)}`);
    }
    return `db.runCommand({ ${parts.join(', ')} })`;
  }
}

function formatUpdateMany(cmd: RawUpdateManyCommand, print: Print): string {
  const args = [print(cmd.filter), print(cmd.update)];
  if (cmd.bypassDocumentValidation) args.push('{ bypassDocumentValidation: true }');
  return `${collectionRef(cmd.collection)}.updateMany(${args.join(', ')})`;
}

function arrayAt(value: object, key: string): readonly unknown[] {
  const entry: unknown = Reflect.get(value, key);
  return Array.isArray(entry) ? entry : [];
}

function objectAt(value: unknown, key: string): object | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const entry: unknown = Reflect.get(value, key);
  return typeof entry === 'object' && entry !== null ? entry : undefined;
}

function isDdlCommand(value: object | undefined): value is AnyMongoDdlCommand {
  return value !== undefined && typeof Reflect.get(value, 'accept') === 'function';
}

export function formatMongoOperations(operations: readonly MigrationPlanOperation[]): string[] {
  const statements: string[] = [];
  for (const operation of operations) {
    const stored = hasStoredValues(operation);
    const print: Print = (value) => mongoshText(value, { stored });
    const formatter = new MongoDdlCommandFormatter(print);
    for (const step of arrayAt(operation, 'execute')) {
      const command = objectAt(step, 'command');
      if (isDdlCommand(command)) statements.push(command.accept(formatter));
    }
    const rewrite = fieldRewriteOf(operation);
    if (rewrite !== undefined) statements.push(formatUpdateMany(rewrite.command, print));
  }
  return statements;
}

/**
 * Wraps `formatMongoOperations` into the family-agnostic
 * `OperationPreview` shape. Each statement carries
 * `language: 'mongodb-shell'`. Mirrors `sqlOperationsToPreview`.
 */
export function mongoOperationsToPreview(
  operations: readonly MigrationPlanOperation[],
): OperationPreview {
  return {
    statements: formatMongoOperations(operations).map((text) => ({
      text,
      language: 'mongodb-shell',
    })),
  };
}

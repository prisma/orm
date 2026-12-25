import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { JsonValue } from '@internal/contract/types';
import { materializeCodec } from '@internal/framework-components/codec';
import type { AnyCodecDescriptor } from '@internal/sql-relational-core/ast';
import { readsDirectly, writesDirectly } from '@internal/sql-relational-core/family-wiring';
import { mysqlCodecDescriptorRegistry } from '@internal/target-mysql/codecs';
import { postgresCodecRegistry } from '@internal/target-postgres/registry';
import { sqliteCodecRegistry } from '@internal/target-sqlite/codecs';
import { type } from 'arktype';
import { describe, expect, it } from 'vitest';

/** Why a codec we ship has to wait, by codec id. A codec listed here costs a promise for every value it reads or writes. */
const codecsThatWait: Readonly<Record<string, string>> = {};

const document = type({ name: 'string' });
/** Type parameters for the codecs that cannot be built without them. */
const typeParams: Readonly<Record<string, JsonValue>> = {
  'sql/varchar@1': { length: 10 },
  'pg/enum@1': { typeName: 'mood' },
  'sql/raw@1': { sql: 'circle' },
  'pg/vector@1': { length: 3 },
  'arktype/json@1': { expression: document.expression, jsonIr: document.json },
};

/** The folders of `packages/3-extensions` that are not extension packs, so have no runtime entry and no codecs. */
const foldersWithoutRuntimeEntry = ['middleware-cache', 'sql-orm-client'];

const extensionsFolder = resolve(import.meta.dirname, '../../../../packages/3-extensions');

/** Every extension in the repository, so that a new one is covered without a change here. */
async function extensionCodecs(): Promise<[string, readonly AnyCodecDescriptor[]][]> {
  const found: [string, readonly AnyCodecDescriptor[]][] = [];
  for (const name of readdirSync(extensionsFolder)) {
    const entry = join(extensionsFolder, name, 'src/exports/runtime.ts');
    if (foldersWithoutRuntimeEntry.includes(name)) continue;
    if (!existsSync(entry)) {
      throw new Error(
        `${name} has no src/exports/runtime.ts, so its codecs cannot be checked. If it has none, name it in foldersWithoutRuntimeEntry.`,
      );
    }
    const { default: extension } = await import(entry);
    const codecs: readonly AnyCodecDescriptor[] = extension.codecs();
    if (codecs.length > 0) found.push([name, codecs]);
  }
  return found;
}

const shipped: [string, readonly AnyCodecDescriptor[]][] = [
  ['postgres', [...postgresCodecRegistry.values()]],
  ['sqlite', [...sqliteCodecRegistry.values()]],
  ['mysql', [...mysqlCodecDescriptorRegistry.values()]],
  ...(await extensionCodecs()),
];

function isDirect(descriptor: AnyCodecDescriptor): boolean {
  const { codecId } = descriptor;
  const params = typeParams[codecId];
  const codec = materializeCodec(
    descriptor,
    params === undefined ? { codecId } : { codecId, typeParams: params },
    { name: codecId },
  );
  return readsDirectly(codec) && writesDirectly(codec);
}

describe('the SQL codecs we ship never wait', () => {
  it('finds the codecs of every target and extension', () => {
    expect(shipped.map(([name]) => name)).toEqual(
      expect.arrayContaining([
        'postgres',
        'sqlite',
        'mysql',
        'arktype-json',
        'citext',
        'cube',
        'hstore',
        'ltree',
        'pgvector',
        'postgis',
      ]),
    );
  });

  it('lists only codecs that exist as waiting', () => {
    const ids = shipped.flatMap(([, codecs]) => codecs.map(({ codecId }) => codecId));
    expect(ids).toEqual(expect.arrayContaining(Object.keys(codecsThatWait)));
  });

  it.each(shipped)(
    'reads and writes the %s codecs directly, except those listed',
    (_name, codecs) => {
      const waiting = codecs.filter((codec) => !isDirect(codec)).map(({ codecId }) => codecId);
      const listed = codecs.map(({ codecId }) => codecId).filter((id) => codecsThatWait[id]);
      expect(waiting).toEqual(listed);
    },
  );
});

import { fileURLToPath } from 'node:url';
import postgresAdapter from '@internal/adapter-postgres/control';
import postgresDriver from '@internal/driver-postgres/control';
import sqlFamily from '@internal/family-sql/control';
import { createControlStack } from '@internal/framework-components/control';
import {
  postgres18,
  postgresDriver as postgresDriverCapabilities,
} from '@internal/postgres/config';
import { prisma7Contract } from '@internal/sql-contract-prisma7/provider';
import postgresTarget from '@internal/target-postgres/control';
import { prisma7PostgresBinding } from '@internal/target-postgres/prisma7-binding';
import { PostgresContractSerializer } from '@internal/target-postgres/runtime';
import { describe, expect, it } from 'vitest';
import fuzzystrmatch from '../src/exports/control';

const serializer = new PostgresContractSerializer();
type SqlContract = Parameters<typeof serializer.serializeContract>[0];

const fixture = (name: string) =>
  fileURLToPath(new URL(`./fixtures/prisma7/${name}.prisma`, import.meta.url));

function load(name: string, composed: readonly (typeof fuzzystrmatch)[] = [fuzzystrmatch]) {
  const stack = createControlStack({
    family: sqlFamily,
    target: postgresTarget,
    adapter: postgresAdapter,
    driver: postgresDriver,
    extensions: composed,
  });
  const path = fixture(name);
  return prisma7Contract(path, {
    binding: prisma7PostgresBinding,
    requiredCapabilities: [...postgres18, ...postgresDriverCapabilities],
  }).source.load({
    composedExtensions: stack.extensions.map((extension) => extension.id),
    defaultNamespaceId: stack.target.defaultNamespaceId,
    composedExtensionContracts: stack.extensionContracts,
    authoringContributions: stack.authoringContributions,
    codecLookup: stack.codecLookup,
    dataTypes: stack.dataTypes,
    controlMutationDefaults: stack.controlMutationDefaults,
    generatorFunctions: stack.generatorFunctions,
    resolvedInputs: [path],
  });
}

describe('a Prisma 7 schema that lists fuzzystrmatch', () => {
  it('declares the extension in the contract, with the pack composed', async () => {
    const loaded = await load('schema');
    if (!loaded.ok) expect.unreachable(JSON.stringify(loaded.failure, null, 2));
    const json = JSON.parse(
      JSON.stringify(serializer.serializeContract(loaded.value as SqlContract)),
    );

    expect(json.storage.namespaces).toMatchObject({
      unbound: {
        entries: { extension: { fuzzystrmatch: { kind: 'extension', name: 'fuzzystrmatch' } } },
      },
    });
  });

  it('declares the extension without the pack composed, since fuzzystrmatch adds no column type', async () => {
    const loaded = await load('schema', []);
    if (!loaded.ok) expect.unreachable(JSON.stringify(loaded.failure, null, 2));
    const json = JSON.parse(
      JSON.stringify(serializer.serializeContract(loaded.value as SqlContract)),
    );

    expect(json.storage.namespaces).toMatchObject({
      unbound: {
        entries: { extension: { fuzzystrmatch: { kind: 'extension', name: 'fuzzystrmatch' } } },
      },
    });
  });

  it('declares the extension in the schema the datasource names', async () => {
    const loaded = await load('schema-in-extensions');
    if (!loaded.ok) expect.unreachable(JSON.stringify(loaded.failure, null, 2));
    const json = JSON.parse(
      JSON.stringify(serializer.serializeContract(loaded.value as SqlContract)),
    );

    expect(json.storage.namespaces).toMatchObject({
      extensions: {
        entries: { extension: { fuzzystrmatch: { kind: 'extension', name: 'fuzzystrmatch' } } },
      },
    });
  });
});

import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import mongoAdapter from '@internal/adapter-mongo/control';
import type {
  ContractSourceContext,
  ContractSourceDiagnostic,
} from '@internal/config/config-types';
import type { Contract } from '@internal/contract/types';
import mongoDriver from '@internal/driver-mongo/control';
import { mongoFamilyDescriptor } from '@internal/family-mongo/control';
import { createControlStack } from '@internal/framework-components/control';
import { type MongoTargetContract, mongoTargetDescriptor } from '@internal/target-mongo/control';
import { prisma6MongoBinding } from '@internal/target-mongo/prisma6-binding';
import { ifDefined } from '@internal/utils/defined';
import { dirname, join, relative } from 'pathe';
import { prisma6Contract } from '../src/provider';

type ReportWarning = (warning: ContractSourceDiagnostic) => void;

export const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');

export const mongoStack = createControlStack({
  family: mongoFamilyDescriptor,
  target: mongoTargetDescriptor,
  adapter: mongoAdapter,
  driver: mongoDriver,
});

/** The same composition `prisma contract emit` builds for a Mongo config. */
export function mongoSourceContext(resolvedInputs: readonly string[]): ContractSourceContext {
  return {
    composedExtensions: mongoStack.extensions.map((extension) => extension.id),
    defaultNamespaceId: mongoStack.target.defaultNamespaceId,
    composedExtensionContracts: mongoStack.extensionContracts,
    authoringContributions: mongoStack.authoringContributions,
    codecLookup: mongoStack.codecLookup,
    dataTypes: mongoStack.dataTypes,
    controlMutationDefaults: mongoStack.controlMutationDefaults,
    generatorFunctions: mongoStack.generatorFunctions,
    resolvedInputs,
  };
}

/**
 * Loads a Prisma 6 schema file or directory through the provider, as `contract emit` does. Diagnostics name the schema by its path relative to the fixtures folder, so expected files hold no machine path.
 */
export function loadPrisma6Schema(absolutePath: string, reportWarning?: ReportWarning) {
  return prisma6Contract(relative(fixturesDir, absolutePath), {
    binding: prisma6MongoBinding,
  }).source.load({
    ...mongoSourceContext([absolutePath]),
    ...ifDefined('reportWarning', reportWarning),
  });
}

/** Loads schema text as `loadPrisma6Schema` loads a file. */
export async function loadPrisma6SchemaText(text: string, reportWarning?: ReportWarning) {
  const directory = await mkdtemp(join(tmpdir(), 'prisma6-schema-'));
  try {
    const schemaPath = join(directory, 'schema.prisma');
    await writeFile(schemaPath, text, 'utf-8');
    return await loadPrisma6Schema(schemaPath, reportWarning);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

/** The contract as `contract.json` holds it, after the target serializer checks it as `contract emit` does. */
export function serializeMongoContract(contract: Contract): unknown {
  const serializer = mongoTargetDescriptor.contractSerializer;
  const serialized: unknown = JSON.parse(
    JSON.stringify(serializer.serializeContract(contract as MongoTargetContract)),
  );
  serializer.deserializeContract(serialized);
  return serialized;
}

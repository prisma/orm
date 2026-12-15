import { changeInContractSource } from '@internal/family-sql/control';
import { isPrismaContractSpace } from '@internal/framework-components/control';
import { UNBOUND_NAMESPACE_ID } from '@internal/framework-components/ir';
import type { SqlStorage } from '@internal/sql-contract/types';
import { APP_UPGRADE_GUIDES_URL } from '@internal/utils/upgrade-guides';
import { PRISMA_TABLES_SCHEMA, RELEASE_CANDIDATE_PRISMA_TABLES_SCHEMA } from '../prisma-tables';
import { resolveDdlSchemaForNamespaceStorage } from './resolve-ddl-schema';

const RESERVED_SCHEMAS: ReadonlySet<string> = new Set([
  PRISMA_TABLES_SCHEMA,
  RELEASE_CANDIDATE_PRISMA_TABLES_SCHEMA,
]);

export interface ReservedSchemaUse {
  readonly namespaceId: string;
  readonly schema: string;
}

/**
 * The namespaces of a contract space other than `_prisma` whose schema is one Prisma keeps its own tables in, or the release candidates of Prisma 8 kept them in. Only the `_prisma` space's contract may declare them, so Prisma's tables are never mixed with a project's own.
 */
export function reservedSchemaUses(
  spaceId: string,
  storage: SqlStorage,
): readonly ReservedSchemaUse[] {
  if (isPrismaContractSpace(spaceId)) return [];
  return Object.keys(storage.namespaces)
    .filter((namespaceId) => namespaceId !== UNBOUND_NAMESPACE_ID)
    .map((namespaceId) => ({
      namespaceId,
      schema: resolveDdlSchemaForNamespaceStorage(storage, namespaceId),
    }))
    .filter(({ schema }) => RESERVED_SCHEMAS.has(schema));
}

export function reservedSchemaSummary({ namespaceId, schema }: ReservedSchemaUse): string {
  return `Namespace "${namespaceId}" of this contract is the schema "${schema}", which is reserved for Prisma's own tables.`;
}

export const RESERVED_SCHEMA_WHY = `Prisma keeps its own tables in the schema "${PRISMA_TABLES_SCHEMA}", and the release candidates of Prisma 8 kept them in "${RELEASE_CANDIDATE_PRISMA_TABLES_SCHEMA}". A project's own tables never go in either, so that Prisma's tables are never mixed with them. This command has changed none of the project's tables. A project that applies migrations decides first, since its planned migrations create the schema: the upgrade instructions at ${APP_UPGRADE_GUIDES_URL} say what to decide. Otherwise, pick a new name for the namespace. If the database already has a schema "<schema>" holding the project's tables, first rename that schema to the new name with ALTER SCHEMA "<schema>" RENAME TO <new name>. Then ${changeInContractSource('rename the namespace to the new name')}; then run the command again.`;

import { capabilityListsFor } from '@internal/family-sql/control';
import type { SuppliedCapabilityList } from '@internal/framework-components/control';
import type { PslDocumentAst } from '@internal/framework-components/psl-ast';
import type { CapabilitiesByVersion } from '@internal/sql-contract/capability-providers';
import { postgresDatabaseVersion } from '../database-capabilities-not-provided';

/**
 * `document` with the `capabilities` block a schema inferred from a PostgreSQL server at `serverVersionNumber` includes, in the form `init` writes it: the supplied list for the server's version by `table` (`+postgres17` for PostgreSQL 17), and the supplied driver list. `document` unchanged when no supplied list matches the server's version.
 */
export function withInferredCapabilities(input: {
  readonly document: PslDocumentAst;
  readonly table: CapabilitiesByVersion;
  readonly serverVersionNumber: number | undefined;
  readonly supplied: readonly SuppliedCapabilityList[];
}): PslDocumentAst {
  const includes = capabilityListsFor({
    table: input.table,
    databaseVersion: postgresDatabaseVersion(input.serverVersionNumber),
    supplied: input.supplied,
  });
  return includes === undefined
    ? input.document
    : { ...input.document, capabilities: { includes } };
}

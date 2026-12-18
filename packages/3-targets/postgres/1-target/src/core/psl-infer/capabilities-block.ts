import {
  capabilityListsFor,
  databaseCapabilitiesProvidedByVersion,
} from '@internal/family-sql/control';
import type { SuppliedCapabilityList } from '@internal/framework-components/control';
import type { PslDocumentAst } from '@internal/framework-components/psl-ast';
import type { CapabilitiesByVersion } from '@internal/sql-contract/capability-providers';
import { postgresDatabaseVersion } from '../database-capabilities-not-provided';

/**
 * `document` with the `capabilities` block a schema inferred from a PostgreSQL server at `serverVersionNumber` includes: the supplied list of what its version provides, by `table`, and the supplied connection list, as `init` writes them. `document` unchanged when the supplied lists name neither.
 */
export function withInferredCapabilities(input: {
  readonly document: PslDocumentAst;
  readonly table: CapabilitiesByVersion;
  readonly serverVersionNumber: number | undefined;
  readonly supplied: readonly SuppliedCapabilityList[];
}): PslDocumentAst {
  const includes = capabilityListsFor({
    provided: databaseCapabilitiesProvidedByVersion({
      table: input.table,
      databaseVersion: postgresDatabaseVersion(input.serverVersionNumber),
    }),
    supplied: input.supplied,
  });
  return includes === undefined
    ? input.document
    : { ...input.document, capabilities: { includes } };
}

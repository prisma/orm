import type { Contract } from '../contract/contract.d';

/**
 * The contract for Supabase's own schemas (`auth`, `storage`), re-exported under
 * a distinct name so the runtime facade can reference it alongside the framework
 * `Contract` (`@internal/contract/types`) without an aliased import. Backs the
 * `service_role` `.supabase` secondary root.
 */
export type SupabaseSchemasContract = Contract;

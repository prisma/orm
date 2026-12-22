import { buildCatalogWarnings } from '../commands/init/catalog-warnings';

/**
 * The code of each warning `orm init` reports, one per situation, so a script can tell them apart. A
 * situation init also reports as an error, such as a probe that failed, carries that error's code.
 */
export const INIT_WARNING_CODES = [
  'CLI.INIT_COMPOSER_LINE_UNREAD',
  'CLI.INIT_COMPOSER_VERSION_MISMATCH',
  'CLI.INIT_DATABASE_BELOW_MINIMUM',
  'CLI.INIT_ENV_EXAMPLE_REPLACED',
  'CLI.INIT_ENV_FILE_KEPT',
  'CLI.INIT_MANIFEST_CREATED',
  'CLI.INIT_MODULE_TYPE_KEPT',
  'CLI.INIT_PNPM_ALLOW_BUILDS_SHARED',
  'CLI.INIT_PNPM_CATALOG_OVERRIDE',
  'CLI.INIT_PNPM_ESBUILD_VERSIONS_ONLY',
  'CLI.INIT_PNPM_VERSION_UNREAD',
  'CLI.INIT_PRISMA6_CLI_BROKEN',
  'CLI.INIT_PRISMA7_CONFIG_COLLISION',
  'CLI.INIT_PRISMA7_CONFIG_IMPORT_NOT_FOUND',
  'CLI.INIT_PRISMA7_CONFIG_UNREADABLE',
  'CLI.INIT_PRISMA7_SCHEMA_LEFT_ALONE',
  'CLI.INIT_PRISMA_LINE_KEPT',
  'CLI.INIT_PROBE_FAILED',
  'CLI.INIT_PROVIDED_BY_CLI_LISTED',
  'CLI.INIT_README_KEPT',
  'CLI.INIT_REQUIRED_PEERS_UNREAD',
  'CLI.INIT_REQUIRED_PEER_INSTALLED_AT_ANOTHER_VERSION',
  'CLI.INIT_REQUIRED_PEER_LEFT_AT_ANOTHER_VERSION',
  'CLI.INIT_SCRIPT_KEPT',
] as const;

export type InitWarningCode = (typeof INIT_WARNING_CODES)[number];

/** The code of each note `orm init` reports: something it did that a person may want to know. */
export const INIT_NOTE_CODES = [
  'CLI.INIT_PNPM_BUILD_SCRIPT_SKIPPED',
  'CLI.INIT_TSCONFIG_UPDATED',
] as const;

/** Something init did that a person may want to know. */
export interface InitNote {
  readonly code: (typeof INIT_NOTE_CODES)[number];
  readonly summary: string;
}

/** Something init left for the user; the run still succeeds. */
export interface InitWarning {
  readonly code: InitWarningCode;
  readonly summary: string;
}

/** The pnpm catalog overrides that pin any of `packages`, as warnings. */
export function catalogWarnings(cwd: string, packages: readonly string[]): readonly InitWarning[] {
  return buildCatalogWarnings(cwd, packages).map((summary) => ({
    code: 'CLI.INIT_PNPM_CATALOG_OVERRIDE',
    summary,
  }));
}

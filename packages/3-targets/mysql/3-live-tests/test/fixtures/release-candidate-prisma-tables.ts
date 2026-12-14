/** The tables the release candidates of Prisma 8 created on MySQL and MariaDB, the same in each from `8.0.0-rc.20`, the first to support MySQL, to `8.0.0-rc.28`, as the statements they ran, copied as text so nothing here depends on today's code. */
export const RELEASE_CANDIDATE_TABLES = [
  `CREATE TABLE IF NOT EXISTS \`_prisma_marker\` (
  \`space\` varchar(191) NOT NULL DEFAULT 'app' PRIMARY KEY,
  \`core_hash\` varchar(191) NOT NULL,
  \`profile_hash\` varchar(191) NOT NULL,
  \`contract_json\` longtext,
  \`canonical_version\` int,
  \`updated_at\` datetime(3) NOT NULL DEFAULT (CURRENT_TIMESTAMP(3)),
  \`app_tag\` text,
  \`meta\` text NOT NULL DEFAULT ('{}'),
  \`invariants\` text NOT NULL DEFAULT ('[]')
)`,
  `CREATE TABLE IF NOT EXISTS \`_prisma_ledger\` (
  \`id\` bigint NOT NULL AUTO_INCREMENT PRIMARY KEY,
  \`created_at\` datetime(3) NOT NULL DEFAULT (CURRENT_TIMESTAMP(3)),
  \`space\` varchar(191) NOT NULL,
  \`migration_name\` text NOT NULL,
  \`migration_hash\` varchar(191) NOT NULL,
  \`origin_core_hash\` varchar(191),
  \`origin_profile_hash\` varchar(191),
  \`destination_core_hash\` varchar(191) NOT NULL,
  \`destination_profile_hash\` varchar(191),
  \`contract_json_before\` longtext,
  \`contract_json_after\` longtext,
  \`operations\` longtext NOT NULL
)`,
] as const;

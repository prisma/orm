# Slice 4: "marker" becomes "signature"

Part of [the plan](../../plan.md). The design is [design.md](../../design.md) section 8, agreed on 2026-11-25. Every name to change, every name that must not, and the mechanisms CI checks are in [inventory.md](inventory.md), written from the code on 2026-12-01; this spec decides, the inventory lists.

The design is strong guidance and our best effort. Its purpose is fixed: after `8.0.0` no public name can change, so before it the record of which contract a contract space was signed with is called a signature everywhere a user, a tool or an extension author can see it. Where the code shows a decision below is wrong, say so with evidence.

## The rule

"marker" becomes "signature", keeping the surrounding words: `readMarker` → `readSignature`, `ContractMarkerRecord` → `ContractSignatureRecord`, `CONTRACT.MARKER_MISSING` → `CONTRACT.SIGNATURE_MISSING`, `db verify --marker-only` → `--signature-only`, the `marker` object in `--json` output → `signature`. In prose and messages the term is "contract signature" on first use in a message or section and "signature" after, which keeps it apart from a cryptographic signature and a PostgreSQL function signature. No alias, re-export or old spelling is kept (the repository's rule against backward-compatibility shims; release-candidate users get an upgrade script).

Internal names are renamed with the public ones, so the code has one word for the thing.

## What is true when this slice is done

1. **No published name says "marker" in this sense.** Every row of inventory sections 1.1 to 1.8 has its proposed name, with the exceptions decided below. That covers the eleven error codes and the constants that hold them, error `meta` fields, the CLI flag and mode, fields in `--json` output and the JSON schemas, exported types, functions and constants, value sets, file names, and the published import path `@prisma/orm-target-mysql/target/marker-lock`.
2. **No message says "marker" in this sense.** Command output, errors, warnings and log scopes (inventory section 3.1).
3. **Docs say "contract signature".** The glossary, the error reference, the reference docs, the decision records and subsystem docs, READMEs, examples and the shipped skill `skills/prisma-8` (inventory section 3.2). Decision records are updated in place.
4. **Names in section 2 of the inventory are unchanged**, and a test or the existing fixtures still pin each stored one: the SQLite and MySQL table `_prisma_marker`, the lock names, the release candidates' `prisma_contract.marker`, the Prisma space's first migration and its `ops.json` ids, release history, and "marker" where it means something else.
5. **Every renamed or removed error code has a record** in `packages/9-public/removed-error-codes.json` naming its replacement, so the check on error codes passes. Every renamed export has its `api-breaks.json` record with a reason, value sets are declared under the new names, and `pnpm api:check`, `api:compat`, `api:sets`, `lint:ratchets` and `check:upgrade-coverage` pass.
6. **Upgrade instructions rewrite user code.** One fragment for applications and one for extension authors under `upgrade-instructions/pending/`, with a script that renames the option, the flag in `package.json` scripts and CI files, the error codes a project matches on, the `--json` fields it reads, and the imported names; with tests of the script. The pending fragments that are not yet released and still teach the old names are rewritten to the new ones, and the pending `platform-paths-an-extension-uses` script maps straight to the new names.
7. **The word does not come back.** A check in CI, modelled on `scripts/lint-legacy-name.mjs`, fails when "marker" appears in a published name, a message or live docs, with the allowances of inventory section 2 listed in it.

## Decisions where the rule alone does not settle it

Each is open to challenge on evidence.

- **Hashes.** `markerHash`, `currentMarkerHash`, `MarkerHashes` and the like follow the rule: `signatureHash`, `SignatureHashes`. A signature is the hashes a space was signed with, when, and its invariants, so "the signature's hash" is accurate, and one rule with no exceptions is easier to keep than a second vocabulary.
- **`SpaceSignature`, the outcome of signing a space, becomes `SpaceSignOutcome`.** The stored row is `SpaceSignatureRecord` by the rule, and a reader would take `SpaceSignature` for it. The code already says "outcome" for this (`DbSignSpaceOutcome`). `SpaceMarkerConflict` becomes `SpaceSignatureConflict` by the rule.
- **The two codes nothing raises are removed**, not renamed: `CONTRACT.MARKER_REQUIRED` and `CONFIG.FAMILY_READ_MARKER_REQUIRED`, with their factories, recorded as removed with no replacement. The error reference stops saying the first is raised. A code kept "reserved" would be a name we keep for all of Prisma 8 for nothing.
- **`MIGRATION.MARKER_MISMATCH` and `MIGRATION.MARKER_NOT_IN_HISTORY` become one code, `MIGRATION.SIGNATURE_NOT_IN_GRAPH`** (agreed with the operator on 2026-12-01). Both report that the database's signature names a contract no migration in the graph starts or ends at, `db migrate` as an error and `migration status` as a warning, and a finding carries the code an error would (ADR 239). "Graph", not "history": the history is the ledger, and the existing codes say `HASH_NOT_IN_GRAPH` and `CHECK_HEAD_REF_NOT_IN_GRAPH`. This also leaves `CONTRACT.SIGNATURE_MISMATCH` without a twin in another namespace. What `migration status` says about the cause and what it advises still differs from `db migrate`; making them agree is a separate change.
- **`MIGRATION.MARKER_CAS_FAILURE` becomes `MIGRATION.CONCURRENT_CHANGE`** (agreed the same day). It is raised when another process changed the signature or the database's policies during a run; `reason` in its payload says which. "Signature" is wrong for the policies, and "CAS failure" names the mechanism, not what happened.
- **`bootstrapSignMarkerQueries` and `buildSignMarkerBootstrapQueries` become `bootstrapSignQueries` and `buildSignBootstrapQueries`.** The rule gives "SignSignature", and the word adds nothing.
- **`MARKER_TABLE_NAME` on SQLite and MySQL keeps its name**, because its value, `_prisma_marker`, is the table's real name until slice 5 replaces those tables. A constant named for a signature table whose value says marker would mislead. Slice 5 removes it.
- **The flag has no alias.** `--marker-only` is gone; the upgrade script rewrites it.
- **Decision record files are renamed** where "marker" is in the title (ADR 021, 042, 333), with their links.
- **The migration graph legend** calls the `contract` and `db` labels "labels", not "markers". It is another meaning of the word, but "db marker" reads as the old term.
- **The client option `verifyMarker` is not settled.** The rule and the plan give `verifySignature`, which reads as checking a cryptographic signature, most of all on `supabase()` beside `jwtSecret`. The alternative is `verifyContractSignature`, from the prose term. The operator decides; until then the option and `VerifyMarkerOption` are left for last.

## Out of scope

- SQLite, MySQL, MariaDB and MongoDB tables and collections (slice 5).
- Prisma CLI, Composer and Console, which may pass the flag, read the `--json` fields or match the codes. They were not searched from this repository. The stream lead's rollout list gets a step to search them before the release that ships this.

## How it is checked

- CI is the check that the whole repository builds and passes; locally, typecheck per package and the test files each dispatch touches.
- A search for "marker" over the whole repository at the end, each remaining hit matched to an allowance in inventory section 2.
- The upgrade script's tests, and the script run against one example application from the last release candidate.
- Manual QA: the commands a user sees the word in today (`db verify`, `db verify --signature-only`, `db sign`, `db migrate --json`, `migration status`, the client's warning on first use), read as a user.

## Alternatives considered

- **Rename only the tables and leave the code's word.** Rejected in the design: no public name can change after `8.0.0`, and a table called `signatures` beside errors called `MARKER_*` is two words for one thing for all of Prisma 8.
- **Keep the old names as aliases for a release.** Rejected: an alias shipped in `8.0.0` is a name kept for all of Prisma 8.

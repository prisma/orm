# ADR 004 — Storage Hash vs Profile Hash (formerly “core hash”)

## Context

- We hash the emitted data contract to tie code, database state, and artifacts together
- A single hash makes any physical or capability tweak look like a breaking schema change
- Teams need to evolve physical settings and enable target features without invalidating every artifact or forcing meaningless migrations
- We also need strong guarantees for changes that do alter the logical meaning of the data model

## Decision

- Split hashing into two layers
- **storageHash** (previously referred to as “coreHash” in early docs): a deterministic hash of the contract’s `storage` section, in its family’s normal form
- **profileHash (pinned)**: a deterministic hash of the capabilities the contract requires (`requiredCapabilities`), the sorted list of their keys
- Store both in artifacts and in the database's contract signature
- Use storageHash for applicability of migrations and plan verification
- Use profileHash to enforce capability parity with the database's contract signature; runtime compares equality to the signature, not a freshly computed runtime profile

## Details

### What each hash covers

`storageHash` is the SHA-256 of `{ storage }`, with `storage` in its family's normal form. `profileHash` is the SHA-256 of `{ requiredCapabilities }`, the list of keys sorted and without duplicates. Neither covers the target, the family, the file's format version, `domain`, `meta` or `extensions`. [ADR 332](ADR%20332%20-%20A%20hash%20covers%20what%20a%20contract%20means%2C%20by%20rules%20that%20do%20not%20change%20within%20a%20major.md) says why each hash covers only its own section and why the rules do not change within a major version; [ADR 010](ADR%20010%20-%20Canonicalization%20Rules.md) gives the computation.

### Emission and storage

- Emitter produces `contract.json` and computes both hashes via canonicalization:
  - `storageHash = sha256(canonicalize({ storage: normalizeStorage(storage) }))`
  - `profileHash = sha256(canonicalize({ requiredCapabilities: sortedCapabilityKeys(requiredCapabilities) }))`, the sorted list of keys without duplicates
- Contract signature stores both hashes (plus optional diagnostic JSON and metadata)
  - Note: the Postgres signature table column is still named `core_hash`, but it stores the **contract `storageHash`**
- Migration edges store complete fromContract and toContract JSON alongside hashes
- Runtime embeds `storageHash` into each Plan's meta and verifies on execute; it reads signature `profile_hash` and enforces equality with the contract's `profileHash`
- Preflight surfaces differences in both hashes with actionable guidance

### Behavior on mismatch

#### storageHash mismatch
- **Migrations**: edge is inapplicable and must be re-planned
- **Runtime**: block or warn per environment policy

#### profileHash mismatch
- **Runtime**: blocking error by default (contract/target-mismatch). The app must re-verify against the database (or update the contract) so the contract signature reflects the pinned profile.
- **Advisors**: suggest reconciliation steps (enable required capabilities, install extensions, or update contract/pins)
- **PPg**: can surface remediation instructions

### Example changes and their effects

- Add nullable column (DDL/storage changes) → new storageHash
- Add an index (DDL/storage changes) → new storageHash
- Add a capability to the contract's `requiredCapabilities` → new profileHash
- Change a physical storage attribute represented in `storage` → new storageHash

## Alternatives considered

- **Single hash for everything**: Simple but noisy and forces unnecessary re-plans and redeploys
- **Multiple fine-grained hashes per section**: More precision but higher complexity and harder UX
- **No hashing, version integers only**: Weak verification and easy to drift undetected

## Consequences

### Positive

- Clear contract for when migrations and queries must be revalidated
- Safer evolutions of physical tuning without breaking logical compatibility
- Better diagnostics and targeted PPg guidance

### Trade-offs

- Slightly more complexity in artifacts and contract signature schema
- Requires careful classification of fields into core vs profile

## Scope and non-goals

### In scope for MVP

- Define canonicalization rules and implement both hashes in emitter
- Persist both hashes in the database's contract signature and artifacts
- Runtime verification against storageHash and errors for profileHash drift
- Preflight diagnostics for both categories

### Out of scope for MVP

- Automated reconciliation for profile drift
- Per-section hashing beyond the two-layer split

## Backwards compatibility and migration

- Existing contracts without profileHash are treated as profileHash = null
- Contract signature migration adds a nullable profile_hash column and a signature schema version bump
- Old environments continue to verify coreHash as before

## Open questions

- Exact boundary for collations and encodings between core and profile
- Future: a "floating mode" could compute a runtime profile from discovered capabilities and check only that it satisfies contract requirements rather than equality. This would be an additive mode; the default remains pinned and contract-derived.
- How to report combined core/profile diffs in a single, readable diagnostic for CI and PPg

## Decision record

- Adopt a two-layer hashing scheme with storageHash for storage identity and profileHash for pinned capability profile
- Verify storageHash for applicability and safety, surface profileHash drift with advisor guidance
- Persist both in artifacts and contract signatures to support deterministic planning, safe execution, and platform insights

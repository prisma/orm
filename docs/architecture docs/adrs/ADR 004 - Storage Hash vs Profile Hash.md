---
type: ADR
title: "Storage Hash vs Profile Hash (formerly “core hash”)"
description: "A contract has two separate hashes, and the database's contract signature stores both. The storage hash covers what is stored and decides whether a migration applies. The profile hash covers only the capabilities that the contract requires. At run time, a difference in either one only leads to a warning, while `prisma db verify` fails."
x-belongs-to: "/design/subjects/data-contract.md"
---

# ADR 004 — Storage Hash vs Profile Hash (formerly “core hash”)

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Data contract](../../design/subjects/data-contract.md). <!-- recall -->

## Context

- We hash the emitted data contract to tie code, database state, and artifacts together
- A single hash makes any physical or capability tweak look like a breaking schema change
- Teams need to evolve physical settings and enable target features without invalidating every artifact or forcing meaningless migrations
- We also need strong guarantees for changes that do alter the logical meaning of the data model

## Decision

- Split hashing into two layers
- **storageHash** (previously referred to as “coreHash” in early docs): a deterministic hash of the contract’s `storage` section, in its family’s normal form
- **profileHash**: a deterministic hash of the capabilities the contract requires (`requiredCapabilities`), the sorted list of their keys
- Store both in artifacts and in the database's contract signature
- Use storageHash for applicability of migrations and plan verification
- The runtime compares the contract signature's `profile_hash` with the contract's `profileHash` and warns when they differ; `prisma db verify` reports the difference. The runtime never computes a profile of its own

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
- Runtime embeds `storageHash` into each Plan's meta. Once per runtime, on its first execute, it reads the contract signature, compares the signature's hashes with the contract's and warns when they differ (`verifyContractSignature: 'onFirstUse'`, the default; `false` turns it off)

### Behavior on mismatch

#### storageHash mismatch
- **Migrations**: edge is inapplicable and must be re-planned
- **Runtime**: a warning, `CONTRACT.SIGNATURE_MISMATCH` ([ADR 333](ADR%20333%20-%20The%20runtime's%20contract%20signature%20check%20only%20warns.md)); `prisma db verify` fails on it

#### profileHash mismatch
- **Runtime**: a warning, `CONTRACT.SIGNATURE_MISMATCH`. Run `prisma db sign`, which checks that the database's version provides the contract's `db.` capabilities and writes the new profile hash.
- **Advisors**: for a profile mismatch alone, `prisma db verify` advises `prisma db sign`. If signing then refuses because the database's version lacks a required capability, the advice is to upgrade the database or remove the capability from the contract's required capabilities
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

## Scope and non-goals

### In scope for MVP

- Define canonicalization rules and implement both hashes in emitter
- Persist both hashes in the database's contract signature and artifacts
- Runtime comparison of both hashes with the contract signature, with a warning on a mismatch (`CONTRACT.SIGNATURE_MISMATCH`)

### Out of scope for MVP

- Automated reconciliation for profile drift
- Per-section hashing beyond the two-layer split

## Backwards compatibility and migration

- Existing contracts without profileHash are treated as profileHash = null
- Contract signature migration adds a nullable profile_hash column and a signature schema version bump
- Old environments continue to verify coreHash as before

## Open questions

- How to report combined core/profile diffs in a single, readable diagnostic for CI and PPg

## Decision record

- Adopt a two-layer hashing scheme with storageHash for storage identity and profileHash for the capabilities the contract requires
- Verify storageHash for applicability and safety, surface profileHash drift with advisor guidance
- Persist both in artifacts and contract signatures to support deterministic planning, safe execution, and platform insights

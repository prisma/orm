# Slice: the contract stores its required capabilities as a list of keys

## Why

The author writes the required capabilities as a list of keys, such as `[...postgres17, ...postgresDriver]`. The contract stores them in another shape: maps grouped by provider, with `true` as every value.

```json
"requiredCapabilities": {
  "db": { "returning": true, "lateral": true },
  "conn": { "interactiveTransactions": true }
}
```

That shape came from the replaced negotiation design, where a capability could have a value other than yes or no. Now it carries nothing a list doesn't:

- The nesting repeats the key's prefix. `db.returning` already says the database provides it.
- `false` means the same as absent, by the hash rules in ADR 332, and nothing sets it.
- It costs a conversion. The SQL family's source options take the grouped form, and `postgresRequiredCapabilities` converts the author's keys into it. A design reviewer flagged the mismatch as something to settle before 8.0.

The stored format and the hash rules are fixed within a major version, so this has to land before 8.0.

## What changes

The contract stores the keys the author wrote, sorted, with no duplicates:

```json
"requiredCapabilities": ["conn.interactiveTransactions", "db.lateral", "db.returning"]
```

- **The framework's contract type** becomes a list of keys. This is a change to the framework domain, agreed with Will on 2026-12-01.
- **The profile hash** is the hash of that sorted list. ADR 332's sentence about flags that are off goes away.
- **The generated `contract.d.ts`** gives the list as literal keys, so the type checks still work. For example, a lock method exists when `'db.forUpdate'` is in the contract's list.
- **The readers** check whether a key is in the list. These are: signing's check, the client's check of its connection, the SQL builder, and the ORM client's include strategy and lock methods. Each reader still splits keys by prefix where it needs to.
- **Every source takes the same list.** The SQL family's source options (`prismaContract`, `prisma7Contract`) take keys, and `postgresRequiredCapabilities` is removed.
- **The one-time upgrade script**, `contract-hash-inputs`, writes the list. It already rewrites this field for release-candidate users, so they don't gain an extra step. It also accepts the grouped form, which has shipped only in dev builds.
- **Docs:** ADR 335's stored example and its wording about grouping, ADR 332's hash rule, the glossary, and the contract's JSON schema.
- **Fixtures, snapshots and examples** are re-emitted.
- **The stored format version stays 1.** ADR 331 fixes format 1 at `8.0.0`. Neither format 1 nor the grouped form has shipped in a release yet, only in dev builds. So format 1 is redefined with the list form, and a dev build's file in the grouped form is refused with the same message as a release candidate's, which points to the upgrade script.

## Decided while shaping

- **What components declare.** Targets, adapters and drivers also declare their capabilities as lists of keys, not grouped maps. Otherwise one concept would have two shapes, plus a conversion between them. This changes the framework's component metadata type, which targets built outside this repository implement. My view: it belongs in the same change, before 8.0, for the same reason as the stored form. Open to challenge if the code shows a reason the grouped form helps a provider.

## Not in this slice

- The paused docs pull request. It resumes after this slice, with the docs written at the level of the design: database-neutral, and not tied to today's packages.
- Syntax in the Prisma schema language.

## Done when

- Every contract, snapshot and fixture in the repository stores a sorted list of keys.
- No code reads the grouped form, except the upgrade script.
- Type tests show:
  - a lock method or `distinctOn` exists only when its key is in the list;
  - creating a client whose connection lacks a required `conn.` key is a type error.
- The upgrade script's tests cover all three inputs:
  - a release candidate's `capabilities` field;
  - a dev build's grouped form;
  - a contract already in list form, which it leaves unchanged.
- The drive code review has passed, and its findings are fixed.

# Slice 8: the decision records and docs describe the capabilities the code has

Slice 8 of [plan.md](plan.md). It runs after the stored rename (prisma/orm#31263), so the docs describe `requiredCapabilities` and the `db.` and `conn.` prefixes. This brief is our best effort: the purpose is fixed, the mechanism is open.

## Purpose

A reader who looks up capabilities meets the current design first, and only it. Today several decision records and subsystem docs describe designs the code no longer has: adapter capability discovery and negotiation when a client connects, a versioned capability schema, extension capability keys, the `sql.` and `postgres.` groups, and the stack's capabilities merged into the contract. Notes saying which parts were superseded make the reader piece the design together from several records.

## What is done

- **Decision records.** Every record that mentions capabilities is read and checked against the code. For each, one of:
  - it is correct, and stays as it is;
  - it is current but some passages describe capabilities wrongly, and those passages are edited in place to say what is true now, with no "superseded" or "amended" notes;
  - its decision is about a capability design the code does not have, and it is deleted, after anything in it that is still true and recorded nowhere else is folded into [ADR 335](../../docs/architecture%20docs/adrs/ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md) or another current record.

  Gaps in the numbering are fine. Every link to a deleted record, in docs, rules, skills, code comments and `ADR-INDEX.md`, points at the current record or is removed.
- **Subsystem docs and references.** Data Contract, Adapters & Targets, Runtime & Middleware Framework, Ecosystem Extensions & Packs, Query Lanes, Migration System and `docs/reference/capabilities.md` are checked against the code, and whatever describes an old design is rewritten. This includes the items listed in [the open items](../../docs/follow-ups.md) about docs that still describe capabilities as negotiated when the client connects, and about the older capability schema and the subsystem docs' older capability examples.
- **The plan** says which slices are done.

## Who writes what

The decision records are design records, so the orchestrating session edits and deletes them, from an audit that subagents write (`wip/slice8/`). The subsystem docs, references and links are implementation work: an implementer writes them from a brief, and reviewers check them.

## Done when

- No decision record or subsystem doc describes a capability design the code does not have.
- The `doc-review` skill's fact checker finds no claim about capabilities that the code contradicts.
- No link points at a deleted record (`pnpm lint:docs` or the repository's link check passes).
- The two docs items named above are Linear tickets now; their lines in [the open items](../../docs/follow-ups.md) are deleted when the tickets close.

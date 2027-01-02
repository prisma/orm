---
type: ADR
title: "Control policy: a framework-locked vocabulary with family-owned dispatch"
description: "Each stored object in a contract has a control policy, which says whether Prisma may change it and how strictly it is checked: `managed` (the default), `tolerated`, `external` or `observed`. It comes from the object, or else from the contract's default. Only the framework adds values. Under the default `external`, no object can be managed. Columns and namespaces have no policy of their own."
x-belongs-to: "/design/subjects/migrations.md"
x-concerns:
  - "/design/subjects/data-contract.md"
  - "/design/subjects/extensions.md"
---

# ADR 224 — Control policy: a framework-locked vocabulary with family-owned dispatch

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Migrations](../../design/subjects/migrations.md). <!-- recall -->

**Status:** Accepted
**Date:** 2026-06-04

---

## At a glance

An application built on Supabase declares a foreign key into `auth.users`, a table Supabase owns and migrates. The migration planner must never emit `CREATE`, `ALTER` or `DROP` against the `auth` schema, because that schema is not the application's to manage. The schema verifier should still compare `auth` with what the extension's contract declares, but a difference must not fail the check: Supabase changes these tables between platform versions, and the application's author cannot change them back.

The contract expresses this with one field. The Supabase extension ships its contract with a default of `observed`, and the planner and verifier do the rest:

```jsonc
{
  "target": "postgres",
  "defaultControlPolicy": "observed",
  "storage": {
    "namespaces": {
      "auth": {
        "entries": {
          "table": {
            "users": {
              "columns": {
                "id":    { "dataType": "pg/uuid", "nullable": false },
                "email": { "dataType": "pg/varchar", "nullable": true }
              }
            }
          }
        }
      }
    }
  }
}
```

The planner emits zero DDL into `auth`. If Supabase drops an index on `auth.users`, `db verify` lists it as a warning and passes, and `db sign`, which records which contract the database was signed with, succeeds too. Two kinds of missing object still fail both commands:

- **The application's own foreign key.** The application's contract declares it, so a missing key or a missing `auth.users` is a failure there.
- **A missing platform role** (`anon`, `authenticated` or `service_role`). The extension declares the roles, and a Postgres role never takes the contract's default: a missing one is always a failure.

When a difference in someone else's object should fail the check, the policy is `external`: the planner still emits nothing, and the verifier requires every declared column, constraint and index to exist and match. A policy can be set on one object, here in PSL, or for the whole contract, here in TypeScript. In both, another team owns the `invoices` table and the application depends on its exact shape:

```prisma
model Invoice {
  id     String @id
  number String
  @@map("invoices")
  @@control(external)
}
```

```ts
defineContract(
  { family, target, defaultControlPolicy: 'external' },
  () => ({
    models: {
      Invoice: model('Invoice', {
        fields: {
          id: field.column(uuidColumn).id(),
          number: field.column(textColumn),
        },
      }).sql({ table: 'invoices' }),
    },
  }),
)
```

A first note on naming, because the word "control" is overloaded in this system. This ADR is about **control policy** — a per-object governance field that says how much of an object's lifecycle the framework owns. It is unrelated to the **control plane** ([ADR 151](ADR%20151%20-%20Control%20Plane%20Descriptors%20and%20Instances.md), [ADR 204](ADR%20204%20-%20Domain%20actions%20vs%20composable%20primitives%20in%20the%20control%20plane.md)), which is the machinery that executes migrate and verify. Control policy is *data carried in the contract*; the control plane is *behaviour that reads it*.

---

## Decision

Every persisted object in a contract carries an optional control policy drawn from a **framework-defined vocabulary**, today four values — `managed`, `tolerated`, `external`, `observed` — that ranges from "the framework owns this completely" to "the framework knows about this but never touches it". A single resolver computes each object's effective policy; the schema verifier and the migration planner both **dispatch** on that policy. The dispatch logic lives **once, on each family's abstract base**; targets contribute only the small, target-specific hooks the dispatch needs. Targets may widen the set of *object kinds* that carry a policy, but they may not add a fifth *value*.

The rest of this document builds that up: the vocabulary, then how an object's policy is resolved and serialized, then where the dispatch lives, then the safety floor that makes `external` trustworthy, then the authoring surfaces. Rejected alternatives are collected at the end.

---

## The vocabulary

The four values sit on a spectrum of framework ownership:

| Policy | Verifier behaviour | Planner / DDL behaviour |
|---|---|---|
| `managed` | Must exist and match exactly; any drift is a `fail`. | Full lifecycle: `CREATE`, `ALTER`, `DROP`. |
| `tolerated` | Declared columns must match; extra, undeclared columns are accepted. | Create if missing; never `ALTER` or `DROP` an existing object. |
| `external` | Declared columns must match exactly; extra columns and constraints are ignored. | Never emit DDL. |
| `observed` | May exist or not, may mismatch; a reported divergence is a `warn`, never a `fail`. | Never emit DDL. |

`managed` is the framework's home ground: it owns the object end to end. Under `external` and `observed` it never creates, alters or drops the object, which is what referencing someone else's schema requires. They differ in what a difference means. Choose `external` when the application cannot work with a different object and its author can get the object or the declaration corrected, such as a table that another team in the same company migrates. Choose `observed` when the object's owner may change it and the application's author can do nothing about it: the verifier warns about differences and fails on none. `tolerated` creates an object once and then leaves it alone, which is useful for objects the framework introduces but does not keep in lockstep.

A later 8.x release may add a value, so the type is an open set: `NonExhaustive<…>` accepts the four values and any other string, as [ADR 341](ADR%20341%20-%20A%20set%20of%20values%20that%20may%20grow%20is%20open%2C%20and%20its%20type%20says%20so.md) asks of a set users both write and read.

```ts
export type ControlPolicy = NonExhaustive<'managed' | 'tolerated' | 'external' | 'observed'>;
```

The vocabulary is **framework-locked**. A target may extend the set of IR node *kinds* that carry a policy — Postgres enums carry one, and so do Postgres roles, for which `external` is the only value allowed — but no target may introduce a fifth *value*. Because only the framework defines values, the verifier and planner dispatch over every value a release knows without ever inspecting which target produced the object, and a value a release does not know never reaches them (below). A new value is a deliberate framework-level change, made only when a concrete need for a fifth posture appears; it is not an extension point targets reach for.

A policy decides two things at once, whether Prisma may write to an object and how strictly the verifier grades it, so code that meets a value it does not know must not guess either: treating it as `managed` could write to a schema the application must never touch, and treating it as any value that never writes picks a strictness the new value may not share. The safe answer is to refuse, or to change nothing:

- **Loading.** The SQL and MongoDB contract validators refuse a contract holding a policy this release does not know, naming the value, so a planner or verifier normally never sees one.
- **Resolving.** Should one get past them, an unknown contract default wins over every object's own policy, in `effectiveControlPolicy`.
- **Planning.** The planners emit no change for an object under an unknown policy.
- **Verifying.** The verifier grades every difference under an unknown policy a `fail`. Without `--strict`, verification still skips an extra table, whatever its policy.
- **Skipping migrations.** A [contract space](ADR%20212%20-%20Contract%20spaces.md) with an unknown policy on any storage element, or an unknown default over any storage element, cannot advance its contract signature without migrations. The rule for the known policies is in [Advancing a contract space that ships no migrations](#advancing-a-contract-space-that-ships-no-migrations).
- **Code outside our packages** that switches over a policy should refuse a value it does not know in its `default` branch.

The cost is the one ADR 341 accepts for such sets: the compiler no longer checks how a policy is written, so a misspelled `control: 'extrenal'` is caught when the contract is validated, not when it compiles.

Adding a value is a change to the framework: its meaning for the verifier and for each family's planner, its place in the SQL, Postgres and MongoDB validators and in the framework's list of known policies, and upgrade instructions for code that switches over the set.

## Resolving an object's effective policy

Most objects never name a policy. An object's effective policy is resolved by a three-level fallback: its own value, else the contract's default, else `managed`. A contract default this release does not know comes first, so no object's own policy can turn it into a known one.

```ts
const knownControlPolicies: ReadonlySet<string> = new Set(['managed', 'tolerated', 'external', 'observed']);

export function effectiveControlPolicy(
  nodeControl: ControlPolicy | undefined,
  defaultControlPolicy: ControlPolicy | undefined,
): ControlPolicy {
  if (defaultControlPolicy !== undefined && !knownControlPolicies.has(defaultControlPolicy)) {
    return defaultControlPolicy;
  }
  return nodeControl ?? defaultControlPolicy ?? 'managed';
}
```

The contract carries the default as a top-level `defaultControlPolicy?: ControlPolicy`. This is the field that does the work in practice: an extension that wraps an externally-owned schema sets `defaultControlPolicy` to `external` or `observed` once, and every object it declares inherits it. A Postgres role is the exception: it is always `external`, whatever the default. An application that owns its whole schema sets nothing and gets `managed` everywhere, which is the behaviour the framework had before control policy existed.

The resolver is deliberately framework-agnostic — it takes two raw optional values, not typed IR nodes — so that the verifier and the planner call the *same* function without depending on each other's types. There is one definition of "effective policy" in the system, and both consumers read it. Neither re-derives the precedence chain on its own, so the two cannot disagree about an object's declared policy. The floor below is the exception today: the SQL planner applies it and the SQL verifier does not yet, nor does the check for a space that ships no migrations, so for a `managed` table under an `external` default the two still disagree. The MongoDB planner, validator derivation and verifier all apply it.

Because the default absorbs the common case, the field is **omitted from the serialized contract whenever an object's effective policy equals the contract default**. A Postgres role is the exception: it always carries `external`. A contract that names no policies serializes identically to one with no notion of control policy at all, and therefore hashes identically. Control hashing is content-addressed, so this property is what lets the field exist without disturbing any contract that does not use it.

Where the field lives is shaped by the contract IR's structure ([ADR 221](ADR%20221%20-%20Contract%20IR%20two%20planes%20with%20uniform%20entity%20coordinate%20and%20pack-contributed%20entity%20kinds.md)). That ADR fixes the framework `Namespace` interface at `{ id, kind }` with no family-specific fields, so there is no single base class on which to hang a per-object field. The policy field is therefore declared on each concrete storage leaf independently — SQL tables and columns, the Mongo collection, the Postgres enum entry, the Postgres role, and any future persisted kind. The cost is that a new persisted kind must opt in explicitly; the benefit is that the framework layer stays honest about knowing nothing family-specific. Each leaf uses the same idiom — an optional readonly field assigned only when present — so an unset policy is never an own-enumerable property and never serializes, and the no-churn property above falls straight out of it.

## Family-owned dispatch, target-supplied hooks

The verifier and the planner both decide what to do per object by switching on its effective policy. That decision is identical across every target within a family, so it lives **once on the family's abstract base** rather than being re-implemented per target. This is the [three-layer polymorphic IR](../subsystems/1.%20Data%20Contract.md#in-memory-representation-polymorphic-ir-class-hierarchy): the framework defines the vocabulary and the resolver, the family owns the dispatch, and the target supplies only the hooks the dispatch cannot know on its own.

For the SQL verifier, the target supplies one hook, `normalizeDefault`, which canonicalises the spelling of column default expressions. Type spelling needs no hook: the contract side is written from the column's data type ([ADR 254](ADR%20254%20-%20Data%20types%20and%20casts.md)), and the target's introspection reports the database's type in that same written form (`int4` and `integer` are the same Postgres type and both arrive as `int4`). Neither step claims that two distinct types are equivalent. After normalisation, column-type comparison is **exact equality** for all four control policies. There is no "compatible-shape" seam; the family base does not delegate a compatibility relation to the target.

**Why there is no compatibility hook.** Column-type compatibility is a question about whether two *codecs'* storage types are interchangeable — a concern that is correct only with full knowledge of the codecs involved. Codecs are an open extension point: a user-supplied codec can map a domain type onto any native type, and a list of "compatible" native-type pairs maintained by the framework or the target would necessarily be incomplete. More critically, any pair that appeared on such a list would silently suppress a `type_mismatch` under `external`, which is the one policy where the framework offers no DDL safety net. A false "compatible" result under `external` is worse than useless: it lets a schema drift go undetected with no corrective path. Exact equality after normalisation is the only guarantee the framework can make honestly.

**Verifier dispatch** maps each policy to a severity per situation:

| Live-vs-declared situation | `managed` | `tolerated` | `external` | `observed` |
|---|---|---|---|---|
| Declared object/column missing | `fail` | `fail` | `fail` | `warn` |
| Declared column type mismatch | `fail` (exact) | `fail` (exact) | `fail` (exact) | `warn` |
| Declared constraint / index missing or different | `fail` | `fail` | `fail` | `warn` |
| Extra, undeclared column | `fail` | accepted | accepted | `warn` |
| Extra constraint / index | `fail` | `fail` | accepted | `warn` |

In the SQL families, `db verify` looks for undeclared tables, columns, constraints and indexes only with `--strict`, so the two "extra" rows apply to those only then.

Undeclared row-level security policies are different, because each one can change which rows a query may read or write. On a `managed` or `tolerated` table, one fails the check with and without `--strict`. On an `external` table it is accepted. On an `observed` table it is a warning, and only with `--strict`: an application on Supabase writes its own policies on `storage.objects`, and a warning about each of them on every run would hide the ones that matter.

The Mongo family base mirrors the same four-way severity dispatch over collections, expressed in terms of existence and index checks rather than column types. The shape of the decision is the family's; only the primitives it compares differ.

**Planner dispatch** gates DDL per policy:

- `managed` — full lifecycle; every operation is permitted.
- `tolerated` — only operations that create a previously-absent top-level object (a table, enum, or schema) are permitted; operations that alter or drop an existing object are suppressed.
- `external` and `observed` — no DDL at all.

## Advancing a contract space that ships no migrations

Each extension's contract is a [contract space](ADR%20212%20-%20Contract%20spaces.md) of its own, and the database holds a [contract signature](ADR%20021%20-%20Contract%20Signature%20Storage.md) for each space: the contract the space was last brought to. A signature normally moves to a new contract when the migrations that lead there run. The Supabase extension ships none, because there is nothing for Prisma to create in it. `db init`, `db update` and `db migrate` therefore record the extension's current contract in such a space's signature, with zero operations, when every storage element in it resolves to `external` or `observed`. Prisma changes nothing there, so there is no work a migration would have done.

A space with a `managed` or `tolerated` element and no migrations cannot be moved to a new contract by those commands, because Prisma would have to create that element and nothing says how. An extension that declares one `managed` table and forgets its migration is refused this way. This check reads each element's own policy without the [`external` floor](#the-external-namespace-safety-floor), so a `managed` element under an `external` default is refused too. A space with no storage elements advances whatever its default, since there is nothing to change.

## The external-namespace safety floor

`external` is only worth trusting if it cannot be defeated by a single careless declaration. Consider an application that imports an `external`-default extension and, by mistake, marks one table inside that namespace as `managed`. Taken literally, that override would invite the planner to emit DDL into a schema the framework must never touch.

The planner refuses. When the contract default is `external`, every object in that contract space resolves to `external` regardless of any per-object override — the floor is not overridable. An `observed` default has no such floor: an object marked `managed` under it is managed. What protects Supabase's tables is that the extension's contract marks no object `managed` or `tolerated`.

```ts
export function governingControlPolicy(
  subject: { readonly explicitNodeControlPolicy?: ControlPolicy | undefined } | undefined,
  defaultControlPolicy: ControlPolicy | undefined,
): ControlPolicy {
  if (defaultControlPolicy === 'external') {
    return 'external';
  }
  return effectiveControlPolicy(subject?.explicitNodeControlPolicy, defaultControlPolicy);
}
```

A mistake of this kind is not silently swallowed. When the floor suppresses DDL that an override would otherwise have produced, the planner records a `warn`-level conflict identifying the suppressed object by its coordinates. The plan still succeeds — the safe outcome already happened — but the contradiction is visible.

The choice to enforce this where the policy is resolved, rather than reject the override at authoring time, is deliberate. A hard authoring error would forbid a legitimate pattern: an extension that is `external` by default but genuinely owns one object within its space. The floor lets that object's declaration stand while guaranteeing the dangerous interpretation can never reach the database. One resolver, `governingControlPolicy`, applies the floor, and every consumer that should honour it calls that resolver; the authoring surface does not duplicate it. MongoDB's collection validator derivation and its verifier resolve each collection with the same `governingControlPolicy`, so a `managed` collection under an `external` default gets no validator in the contract and is verified as `external`: in MongoDB the validator is part of the contract, so a contract that described one would promise the database something the planner will never apply, and a verifier that graded the collection as `managed` would fail on differences the planner will never repair.

## Authoring surfaces

The contract default is set wherever a contract is specified, with parity across authoring surfaces. The PSL specifier and the TypeScript builder both accept `defaultControlPolicy`, and both apply it through one shared step so a value carried in the source contract wins over a specifier-supplied default.

PSL additionally gains a model-level `@@control(<policy>)` attribute for per-object overrides; it reuses the existing parameterized-attribute grammar and lowers to the same storage-leaf field the TypeScript surface produces. Both paths converge on the single IR field and the single resolver, so the dispatch above is blind to how an object's policy was authored.

MongoDB differs in three points:

- **TypeScript config helpers** refuse a specifier default that would change the policy, because `defineContract` has by then decided by the policy which collections get a validator and which enums it accepts. The default is written in `defineContract`.
- **The PSL specifier**, `mongoContract`, doesn't take the option.
- **MongoDB PSL** has no `@@control`.

---

## Consequences

An extension that wraps an externally-owned schema sets `defaultControlPolicy` once. Every object it declares stays out of application migration plans automatically, with no per-object ceremony. With `external` the verifier fails on any declared object that is missing or different; with `observed`, as in the opening example, it warns.

The cost of `observed` is that a difference the application does depend on, such as a dropped column that a query reads, is a warning among the others and not a failure. It also weakens what a contract signature says: a current signature for the Supabase extension's space means the database was signed with that contract and has the platform roles, not that its tables match it exactly.

The common case stays free. An application that owns its whole schema names no policies, resolves to `managed` everywhere, and produces byte-identical contract hashes to a world without control policy. The field is invisible to anyone who does not use it.

Dispatch lives once per family. A new SQL target inherits the four-way semantics for free and supplies only its own native-type normaliser and any target-only carrier kinds; no gating logic is copied per target.

The cost is borne at the IR leaves. Because the framework namespace interface carries no family-specific base ([ADR 221](ADR%20221%20-%20Contract%20IR%20two%20planes%20with%20uniform%20entity%20coordinate%20and%20pack-contributed%20entity%20kinds.md)), each new persisted object kind must add the policy field explicitly. The idiom is mechanical and well-worn across the existing carriers, but it is a recurring touch-point a future kind must remember.

---

## Alternatives considered

**A fifth value, contributed per target.** A target could be allowed to introduce its own posture — say, `read-only` — alongside the four. Rejected: the values come from the framework alone so that the verifier and planner can dispatch without inspecting the target, and a value each target defines for itself would force every framework-level consumer to handle a posture it cannot reason about. A genuine need for a fifth posture is a framework decision, made once for everyone, not a target escape hatch.

**Per-column policy overrides.** Letting a column carry a policy distinct from its table. Rejected: no consumer needs a `managed` table with an `external` column, and supporting it adds a resolution level (object, then column, then default) that both the verifier and planner would have to thread through. Columns inherit their table's effective policy. The field could be added to columns later without disturbing the resolver's shape if a real case appears.

**Namespace-level policy inheritance.** Marking a namespace `external` so its contents inherit, rather than setting a contract default. Rejected: policy boundaries align with contract-space boundaries — an extension that wraps an external schema takes one policy for all its tables, and an application is `managed` except for single tables it marks — so no consumer needs different policies for different namespaces of one contract space. Per-namespace inheritance would add grammar, an IR field, and a resolver level with nothing yet to justify it. It remains cheap to add: one optional namespace field and one rung in the resolver. The case that would motivate it is an introspect-an-existing-database workflow, where a single space legitimately straddles owned and adopted objects.

**Rejecting `managed`-inside-`external` at authoring time.** Treating the override in the safety-floor scenario as a hard error rather than a suppressed-with-warning. Rejected: it would forbid the legitimate pattern of an `external`-default space that genuinely owns one object, and the planner floor already guarantees the unsafe interpretation cannot reach the database. A visible warning preserves both the guarantee and the legitimate case.

**`external` for the Supabase extension.** Rejected: its contract describes one build of Supabase, and other builds differ. A new hosted project in December 2026 differed from it in 37 places, so `db verify` and `db sign` would fail on objects the project's owner cannot change. A contract captured from that newer build would fail on older projects instead, and again at Supabase's next change.

**`external` for `auth.users` alone, with the rest `observed`.** Applications reference `auth.users` more than any other Supabase table, so its differences could stay failures while the rest became warnings. Rejected: the application's own foreign key already fails when the table or the key is gone, and one index that Supabase drops from `auth.users` would again block every project with a difference nobody there can fix.

**Introspection-driven defaulting.** Having an "adopt an existing database" tool assign policies to the objects it generates based on which schema owns them. Out of scope rather than rejected: such a tool's job is to choose the right `defaultControlPolicy` for each space it emits. This ADR provides the vocabulary and the dispatch; it does not decide how a generator should assign them.

---

## References

- [ADR 221 — Contract IR: two planes with a uniform entity coordinate and pack-contributed entity kinds](ADR%20221%20-%20Contract%20IR%20two%20planes%20with%20uniform%20entity%20coordinate%20and%20pack-contributed%20entity%20kinds.md) — the two-plane IR and the `Namespace { id, kind }` constraint that places the policy field on each storage leaf.
- [Three-layer polymorphic IR](../subsystems/1.%20Data%20Contract.md#in-memory-representation-polymorphic-ir-class-hierarchy) — the framework-vocabulary → family-dispatch → target-hook layering instantiated here.
- [ADR 151 — Control plane descriptors and instances](ADR%20151%20-%20Control%20Plane%20Descriptors%20and%20Instances.md) and [ADR 204 — Domain actions vs composable primitives in the control plane](ADR%20204%20-%20Domain%20actions%20vs%20composable%20primitives%20in%20the%20control%20plane.md) — the *control plane* (migrate/verify execution), distinct from the *control policy* this ADR defines.

---
changes:
  - id: sti-variant-relation-target-base-table
    summary: |
      A relation to a single-table variant (a model with `@@base` and no `@@map`) on a SQL database now stores its foreign key against the table of the variant's base model, and `prisma contract emit` refuses it with `PSL_UNKEYED_REFERENCE_TO_STI_VARIANT` unless its referenced fields map to exactly the columns of a primary key, a unique constraint or a unique index without `where:` of that table, in the order the key lists them. Such a relation used to name a table called after the variant model, which does not exist. The detection finds every schema file that declares a variant; read all the schema files of the contract to find the relations whose type is a single-table variant.
    detection:
      glob: "**/*.prisma"
      matches:
        - '@@(?:\s|/\*[^*]*(?:\*(?!/)[^*]*)*\*/|//[^\r\n]*[\r\n])*base\b'
  - id: sti-variant-table-entities-refused
    summary: |
      `prisma contract emit` now refuses, with `PSL_TABLE_ENTITY_ON_STI_VARIANT`, `@@rls` on a single-table variant and a PostgreSQL policy whose `target` is a single-table variant. Both used to name a table called after the variant model, which does not exist, and on the base table they would apply to the rows of every variant. The detection finds every schema file that declares a variant; read all the schema files of the contract to find these declarations.
    detection:
      glob: "**/*.prisma"
      matches:
        - '@@(?:\s|/\*[^*]*(?:\*(?!/)[^*]*)*\*/|//[^\r\n]*[\r\n])*base\b'
---

# Relations, `@@rls` and policies that name a single-table variant

A single-table variant is a model with `@@base(Base, "value")` and no `@@map`: its rows are stored in the table of its base model. A contract can be split across several schema files, and a variant, the relations to it and the policies that name it can each be in a different file. The detection therefore only finds the files where the attribute `@@base` appears, also when whitespace or a comment separates `@@` from `base`. A match is a reason to check, not a finding: the text may be in a comment, the variant may have its own `@@map`, or the schema may be a MongoDB one, where neither entry applies. When a file matches, read all the schema files of its contract as described below.

## `sti-variant-relation-target-base-table`

Read every schema file of the contract. For each relation field whose type is a single-table variant and that has `references: [...]`, look at the columns the referenced fields map to:

- If they are exactly the columns of the base model's `@id` or `@@id`, of a `@unique` or `@@unique` of the base, or of an `@@index(..., unique: true)` without `where:` on the base, in the order that key lists them, the relation emits. For a composite key, reorder `references` (and `fields` with it, pair by pair) to the key's order. Its foreign key now references the base model's table. Run `prisma contract emit`, then plan and apply a migration.
- Otherwise emit refuses it with `PSL_UNKEYED_REFERENCE_TO_STI_VARIANT`. The database cannot enforce a foreign key against columns that no primary key or unique constraint covers, and a unique index with a `where:` condition, such as the scoped index a variant declares, does not count. Such a relation never had a usable foreign key: it named a table that does not exist. Either reference a key of the base table, through a field of the variant mapped onto that key's column, or remove the relation:

  ```prisma
  model Person {
    id   Int    @id
    kind String

    @@discriminator(kind)
    @@map("person")
  }

  model Staff {
    personId Int    @map("id")
    notes    Note[]

    @@base(Person, "staff")
  }

  model Note {
    id      Int   @id
    staffId Int
    staff   Staff @relation(fields: [staffId], references: [personId])
  }
  ```

A relation cannot yet reference a field the variant inherits from its base, such as `references: [id]`; emit reports `PSL_UNRESOLVED_REFERENCE` for it, as it did before.

## `sti-variant-table-entities-refused`

Read every schema file of the contract. Emit now refuses each of these with `PSL_TABLE_ENTITY_ON_STI_VARIANT`:

- `@@rls` on a single-table variant. Declare `@@rls` on the base model instead.
- A PostgreSQL policy block (`policy_select`, `policy_insert` and the others) whose `target` is a single-table variant. Target the base model instead, which must then declare `@@rls`, and limit the rows with the policy's `using` or `withCheck` predicate, for example ``using = sql`kind = 'staff'` ``. When the base is in another namespace than the policy, write its namespace, as in `target = people.Person`; the message names the base that way.

Then run `prisma contract emit`, and plan and apply a migration.

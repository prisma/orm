---
changes:
  - id: mongo-config-default-control-policy
    summary: |
      `typescriptContract` and `typescriptContractFromPath` from `@prisma/orm-family-mongo/contract-ts` or `@prisma/orm-family-mongo/contract-ts/config-types` no longer take `defaultControlPolicy`: TypeScript reports it, and one other than `managed` is refused with `CONTRACT.ARGUMENT_INVALID` when the contract sets no default itself. Write `defaultControlPolicy` in `defineContract` instead.
    detection:
      glob: "**/*.{ts,mts,cts}"
      matches:
        - '(?<![\s\S])(?=[\s\S]*orm-family-mongo/contract-ts(?:/config-types)?[\x27"])[\s\S]*\bdefaultControlPolicy\b'
---

## `mongo-config-default-control-policy`

This applies to a config that calls `typescriptContract` or `typescriptContractFromPath` with `defaultControlPolicy`. If the contract sets its own `defaultControlPolicy`, or the option says `managed`, the option changes nothing, but TypeScript reports it: remove it, and you are done. Otherwise `prisma contract emit` is refused with `CONTRACT.ARGUMENT_INVALID`, too.

1. Keep a copy of the current `contract.json`, for step 3.
2. Move the option into the contract, and run `prisma contract emit`:

   ```ts
   // Before, in the config
   typescriptContractFromPath('./contract.ts', undefined, { defaultControlPolicy: 'external' });

   // After, in the config
   typescriptContractFromPath('./contract.ts');

   // After, in contract.ts
   export const contract = defineContract({ defaultControlPolicy: 'external', models: { User, Post } });
   ```

3. Compare the two `contract.json` files. A validator is the schema by which MongoDB checks each document a collection takes, and Prisma derives one only for a collection that it manages. The old contract also had validators for the collections that only the config's default left unmanaged, because that policy came too late, and the new one does not. Tell the user which collections lost theirs, and what that means:
   - The database keeps its validators, and MongoDB goes on applying them.
   - Under `tolerated`, Prisma still creates a collection that is missing, but now without a validator.
   - `prisma db verify` no longer asks for them. For one that is still in the database, it reports nothing under `external`, and a warning under `observed` and `tolerated`. With `--strict` it fails under `tolerated`, so tell a user whose project runs `--strict`, such as in CI.

   If Prisma should manage one of these collections after all, set `controlPolicy: 'managed'` on its model and emit again. Under a default of `external` that has no effect, because `external` governs every collection.
4. If a collection lost its validator, the storage hash changed, so each database has to record the new contract. Where the project uses migrations, plan one and run it. It has no operations, and warnings about what it left out are expected. Where the project signs its databases instead, run `prisma db sign`.

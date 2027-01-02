---
changes:
  - id: mongo-target-declares-id-generator-functions
    summary: |
      The MongoDB target declares the generator functions `uuid`, `cuid`, `ulid`, `nanoid` and `ksuid`, binds them to `mongo/string@1` and `uuid` also to `mongo/uuid@1`, and registers their generators. A MongoDB extension pack that declares a function or registers a generator of the same name is refused with `CONTRACT.PACK_CONTRIBUTION_INVALID`.
    detection:
      glob: "**/*.{ts,mts,cts}"
      matches:
        - '\bgeneratorFunctions\s*:'
        - '\bmutationDefaultGenerators\b'
---

## `mongo-target-declares-id-generator-functions`

This applies only to an extension pack for MongoDB that contributes its own `uuid`, `cuid`, `ulid`, `nanoid` or `ksuid` function, or a generator with the id `uuidv4`, `uuidv7`, `cuid2`, `ulid`, `nanoid` or `ksuid`.

- Remove the function's `signature`, its bindings to `mongo/string@1` and `mongo/uuid@1`, and the generator from `controlMutationDefaults.generatorDescriptors` and `mutationDefaultGenerators`. Keep a binding of the function to a codec of your own; it now adds to the target's function.
- If your function generates another kind of value, give it and its generator names of their own.

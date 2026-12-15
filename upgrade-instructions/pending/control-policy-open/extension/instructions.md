---
changes:
  - id: extension-control-policy-may-grow
    summary: |
      `ControlPolicy` (`'managed'`, `'tolerated'`, `'external'` or `'observed'`, set on an object in a contract or as the contract's `defaultControlPolicy`) is now `NonExhaustive<…>`, so a later 8.x release may add a policy. A policy decides both whether Prisma may change an object and how strictly verification checks it, so code that meets one it does not know must not guess either.

      What to do:

      - Where code checks every policy, with a `switch` or a `const unreachable: never = policy` assignment, add a `default` branch that refuses the policy: change nothing and report it. Do not treat it as `'managed'`, which could change an object the application must never touch.
      - Name all four policies (`managed`, `tolerated`, `external`, `observed`) in their own cases before the `default` branch; the compiler cannot check that you handled every one.

      ```ts
      import { effectiveControlPolicy } from '@prisma/orm-framework/contract';

      const policy = effectiveControlPolicy(table.control, contract.defaultControlPolicy);
      switch (policy) {
        case 'managed': /* … */ break;
        case 'tolerated': /* … */ break;
        case 'external': /* … */ break;
        case 'observed': /* … */ break;
        default:
          throw new Error(`Unknown control policy ${policy}; change nothing.`);
      }
      ```

      - A misspelled policy, such as `control: 'extrenal'`, no longer fails to compile. It is refused, naming the value, when the contract is validated: by `contract emit`, by any command that reads the contract, and when the client loads it.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bControlPolicy\b'
        - '\b(?:controlPolicy|defaultControlPolicy)\b'
        - '\.control\b'
---

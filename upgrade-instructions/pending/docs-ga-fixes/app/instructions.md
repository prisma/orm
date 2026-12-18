---
changes:
  - id: error-links-name-the-entry
    summary: |
      An error's `docsUrl` that Prisma ORM's own code sets now names the error's entry on the error reference page directly, as `https://www.prisma.io/docs/orm/reference/error-reference#<CODE>`. It was `https://www.prisma.io/docs/orm/reference/error-reference/<CODE>`, which the docs site redirects to the same entry. `docsUrlFor(code)` from `@prisma/orm-framework/utils/structured-error` returns the new form. A link the CLI adds to a diagnostic that carries none keeps the old form. Code or tests that compare a `docsUrl` with the old form must accept the new one.
    detection:
      glob: "**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx,json,snap,sh,bash,yml,yaml}"
      matches:
        - 'docs/orm/reference/error-reference/[A-Z]'
  - id: ci-notice-wording
    summary: |
      The one-line notice `MIGRATION.REF_NOT_ADVANCED_IN_CI` now ends `Silence this notice with --no-advance-ref.`; it said `Silence this warning`. Its code and severity (`info`) are unchanged. A script that matches the old text matches the code instead.
    detection:
      glob: "**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx,snap,sh,bash,yml,yaml}"
      matches:
        - 'Silence this warning with --no-advance-ref'
  - id: contract-infer-lists-capabilities
    summary: |
      `prisma contract infer` on PostgreSQL now writes a `capabilities` block into the schema it infers, as `prisma orm init` does: the list for the database's own version and the driver's list, such as `+postgres17` and `+postgresDriver`. The next `prisma contract emit` no longer warns `CONTRACT.REQUIRED_CAPABILITIES_NOT_LISTED`. When `prisma.config.ts` lists `requiredCapabilities` beside the contract path, infer writes no block, as before. No action is needed.
---

## `error-links-name-the-entry`

Where your code or tests compare an error's `docsUrl` with `https://www.prisma.io/docs/orm/reference/error-reference/<CODE>`, compare it with `https://www.prisma.io/docs/orm/reference/error-reference#<CODE>` for links Prisma ORM sets itself, or match only the code. Both forms open the same entry.

## `ci-notice-wording`

Where a script matches the text of the `MIGRATION.REF_NOT_ADVANCED_IN_CI` notice, match the code `MIGRATION.REF_NOT_ADVANCED_IN_CI` instead.

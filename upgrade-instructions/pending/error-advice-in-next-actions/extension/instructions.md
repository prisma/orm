---
changes:
  - id: error-advice-in-next-actions
    summary: |
      Many errors of Prisma ORM no longer have `fix`. Their advice is in `nextActions`, a list of labelled actions, and a cause that `fix` named is at the end of `why`. Some errors still have `fix`, so code that reads it from a caught error should read `nextActions`, and also `fix` where an error still has it.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs,vue,svelte,astro}"
      matches:
        - '[\w$)\]!?]\.fix\b(?!\s*(?:\(|=(?!=)))'
        - '[\w$)\]!?.]\[[''"]fix[''"]\]|[''"]fix[''"]\s+in\s|[\w$)],\s*[''"]fix[''"]\s*\)|\btoHaveProperty\(\s*[''"]fix[''"]'
        - '\bfix\b(?:\s*[,:=](?:[^{}]|\{[^{}]{0,200}\}){0,200})?\s*\}\s*(?:=(?![=>])|of\b|:\s*[\w$.]*Error\b|\)\s*(?:=>|\{))'
        - '[''"`](?:CLI|CONFIG|CONTRACT|DRIVER|MIGRATION|ORM|PLAN|POSTGIS|PSL|RUNTIME|SUPABASE)\.[A-Z][A-Z_0-9]*[''"`][\s\S]{0,1000}\bfix\s*:|\bfix\s*:[\s\S]{0,1000}[''"`](?:CLI|CONFIG|CONTRACT|DRIVER|MIGRATION|ORM|PLAN|POSTGIS|PSL|RUNTIME|SUPABASE)\.[A-Z]'
---

## `error-advice-in-next-actions`

This entry is only about code that reads `fix` from an error of Prisma ORM, in the extension or in its tests. That includes code that copies it into a new error, as in `fix: cause.fix`. The search also finds errors for which the extension writes the text of `fix` itself; they are not what this entry is about.

Look for code that reads `fix` from an error of Prisma ORM: in a `catch`, in an error handler or logger, and in tests that assert it. It can also be destructured, as in `const { fix } = error`, or read by name, as in `'fix' in error`. An error of Prisma ORM has a `code` such as `CONTRACT.VALIDATION_FAILED`, and `isStructuredError` from `@prisma/orm-framework/utils/structured-error` recognizes it. The search can also find a `fix` that belongs to something else, such as an option of another library. Leave that as it is.

`error.fix` can now be `undefined`, and TypeScript doesn't report it, because the type still has the field. Read `nextActions`, and also `fix` where an error still has it. Some errors have both, and then `fix` can say more:

```ts
import { isStructuredError } from '@prisma/orm-framework/utils/structured-error';

function adviceOf(error: unknown): string | undefined {
  if (!isStructuredError(error)) return undefined;
  // Before: return error.fix;
  const actions = (error.nextActions ?? []).map(({ label, command, commands = [], url }) =>
    [label, command, ...commands, url].filter(Boolean).join(': '),
  );
  const advice = [...actions, error.fix].filter(Boolean).join('\n');
  return advice === '' ? undefined : advice.replaceAll('{bin}', 'prisma');
}
```

Take the command and the address as well as the label, because the label alone can say less than `fix` did. `{bin}` stands for the name of the command-line tool, `prisma`.

Where you copy the advice of an error of Prisma ORM into a new error, don't make one text of it. Pass `nextActions: cause.nextActions` on beside `fix: cause.fix`, so that the commands stay in their own field.

If you show or store `fix` without `why`, add `why`: a sentence of `fix` that named a cause is now at the end of it.

A test that asserts `fix` asserts `nextActions` instead, for example `expect(error).toMatchObject({ code: 'CONTRACT.TARGET_MISMATCH', nextActions: [{ kind: 'user-choice', label: 'Align contract target and config target' }] })`. To tell whether an error still has `fix`, run the test: when it fails, copy the next actions from the failure; when it passes, leave it.

---
changes:
  - id: error-advice-in-next-actions
    summary: |
      Many errors of Prisma ORM no longer have `fix`. Their advice is in `nextActions`, a list of labelled actions, and a cause that `fix` named is at the end of `why`. Some errors still have `fix`, so code that reads it from a caught error should read `nextActions` and fall back to `fix`.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - '(?<![\s\S])(?=[\s\S]*(?:@prisma/orm-|\bisStructuredError\b|[''"`](?:CLI|CONFIG|CONTRACT|DRIVER|MIGRATION|ORM|PLAN|RUNTIME)\.))[\s\S]*(?:(?:\b(?:e|ex)|[Ee]rr(?:or)?|[Cc]ause|[Rr]eason|[Ee]xception|[Ff]ailure|[Tt]hrown|[Cc]aught|[Rr]ejection)|\bas\s[^()]{1,200}\))[!?]?(?:\.\s*fix\b(?!\s*(?:\(|=(?!=)))|(?:\?\.)?\[[''"]fix[''"]\])'
        - '(?<![\s\S])(?=[\s\S]*(?:@prisma/orm-|\bisStructuredError\b|[''"`](?:CLI|CONFIG|CONTRACT|DRIVER|MIGRATION|ORM|PLAN|RUNTIME)\.))[\s\S]*(?:\bisStructuredError\(\s*([\w$]+)|\b([\w$]+)[!?]?\.code\b)[\s\S]{0,1000}\b(?:\1\2)[!?]?(?:\.\s*fix\b(?!\s*(?:\(|=(?!=)))|(?:\?\.)?\[[''"]fix[''"]\])'
        - '(?<![\s\S])(?=[\s\S]*(?:@prisma/orm-|\bisStructuredError\b|[''"`](?:CLI|CONFIG|CONTRACT|DRIVER|MIGRATION|ORM|PLAN|RUNTIME)\.))[\s\S]*(?:\{(?:[^{}]|\{[^{}]{0,300}\}){0,300}?\bfix\b(?:[^{}]|\{[^{}]{0,300}\}){0,300}\}\s*(?:=\s*[^;\n]*(?:(?:\b(?:e|ex)|[Ee]rr(?:or)?|[Cc]ause|[Rr]eason|[Ee]xception|[Ff]ailure|[Tt]hrown|[Cc]aught|[Rr]ejection))\b|:\s*[\w$.]*Error\b)|\bcatch\s*\(\s*\(?\s*\{(?:[^{}]|\{[^{}]{0,300}\}){0,300}?\bfix\b(?:[^{}]|\{[^{}]{0,300}\}){0,300}\})'
        - '(?<![\s\S])(?=[\s\S]*(?:@prisma/orm-|\bisStructuredError\b|[''"`](?:CLI|CONFIG|CONTRACT|DRIVER|MIGRATION|ORM|PLAN|RUNTIME)\.))[\s\S]*(?:[''"]fix[''"]\s+in\s|(?:\b(?:e|ex)|[Ee]rr(?:or)?|[Cc]ause|[Rr]eason|[Ee]xception|[Ff]ailure|[Tt]hrown|[Cc]aught|[Rr]ejection)\s*,\s*[''"]fix[''"]|\btoHaveProperty\(\s*[''"]fix[''"])'
        - '[''"`](?:CLI|CONFIG|CONTRACT|DRIVER|MIGRATION|ORM|PLAN|RUNTIME)\.[A-Z][A-Z_0-9]*[''"`](?:[^{}]|\{[^{}]{0,300}\}){0,300}\bfix\s*:'
        - '\bfix\s*:(?:[^{}]|\{[^{}]{0,300}\}){0,300}\bcode\s*:\s*[''"`](?:CLI|CONFIG|CONTRACT|DRIVER|MIGRATION|ORM|PLAN|RUNTIME)\.'
---

## `error-advice-in-next-actions`

Look for code that reads `fix` from an error of Prisma ORM: in a `catch`, in an error handler or logger, and in tests that assert it. It can also be destructured, as in `const { fix } = error`, or read by name, as in `'fix' in error`. An error of Prisma ORM has a `code` such as `CONTRACT.VALIDATION_FAILED`, and `isStructuredError` from your database package's `runtime` path recognizes it. Leave a `fix` that belongs to something else as it is.

`error.fix` can now be `undefined`, and TypeScript doesn't report it, because the type still has the field. Read `nextActions` first, and `fix` when there are none:

```ts
import { isStructuredError } from '@prisma/orm-postgres/runtime';

function adviceOf(error: unknown): string | undefined {
  if (!isStructuredError(error)) return undefined;
  // Before: return error.fix;
  if (error.nextActions === undefined || error.nextActions.length === 0) return error.fix;
  return error.nextActions
    .map(({ label, command, url }) => [label, command ?? url].filter(Boolean).join(': '))
    .join('\n')
    .replaceAll('{bin}', 'prisma');
}
```

Take the command and the address as well as the label, because the label alone can say less than `fix` did. `{bin}` stands for the name of the command-line tool, `prisma`.

If you show or store `fix` without `why`, add `why`: a sentence of `fix` that named a cause is now at the end of it.

A test that asserts `fix` asserts `nextActions` instead, for example `expect(error).toMatchObject({ code: 'CONTRACT.TARGET_MISMATCH', nextActions: [{ kind: 'user-choice', label: 'Align contract target and config target' }] })`. An error that still has `fix` keeps its assertion.

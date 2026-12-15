import { defineConfig } from '@repo/tsdown';

export default defineConfig({
  entry: [
    'src/exports/authoring-namespaces.ts',
    'src/exports/tagged-literal.ts',
    'src/exports/type-choice-messages.ts',
    'src/exports/test/control.ts',
    'src/exports/test/execution.ts',
    'src/exports/codec.ts',
    'src/exports/components.ts',
    'src/exports/authoring.ts',
    'src/exports/control.ts',
    'src/exports/emission.ts',
    'src/exports/execution.ts',
    'src/exports/ir.ts',
    'src/exports/psl-ast.ts',
    'src/exports/runtime.ts',
    'src/exports/utils.ts',
  ],
});

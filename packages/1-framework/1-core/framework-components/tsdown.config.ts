import { defineConfig } from '@repo/tsdown';

export default defineConfig({
  entry: [
    'src/exports/written-value.ts',
    'src/exports/number-classifier.ts',
    'src/exports/runtime-abort.ts',
    'src/exports/control-stack.ts',
    'src/exports/execution-stack.ts',
    'src/exports/psl-parsing.ts',
    'src/exports/authoring-namespaces.ts',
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

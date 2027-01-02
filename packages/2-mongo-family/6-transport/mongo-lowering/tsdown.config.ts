import { defineConfig } from '@repo/tsdown';

export default defineConfig({
  entry: {
    index: 'src/exports/index.ts',
    'raw-command': 'src/exports/raw-command.ts',
  },
});

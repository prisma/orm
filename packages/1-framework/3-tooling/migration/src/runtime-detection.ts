import type { NonExhaustive } from '@internal/utils/types';
import { errorScaffoldRuntimeUnknown } from './errors';

export type ScaffoldRuntime = NonExhaustive<'node' | 'bun'>;

export function detectScaffoldRuntime(): ScaffoldRuntime {
  if (typeof (globalThis as { Bun?: unknown }).Bun !== 'undefined') return 'bun';
  return 'node';
}

export function shebangLineFor(runtime: ScaffoldRuntime): string {
  switch (runtime) {
    case 'bun':
      return '#!/usr/bin/env -S bun';
    case 'node':
      return '#!/usr/bin/env -S node';
    default:
      throw errorScaffoldRuntimeUnknown(runtime);
  }
}

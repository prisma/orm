import type { GeneratedValueSpec } from '@internal/contract/types';
import { InvariantError } from '@internal/utils/invariant-error';
import type { BuiltinGeneratorId } from './generator-ids';
import { idGenerators } from './generators';

function isBuiltinGeneratorId(id: string): id is BuiltinGeneratorId {
  return Object.hasOwn(idGenerators, id);
}

export function generateId(spec: GeneratedValueSpec): string {
  if (!isBuiltinGeneratorId(spec.id)) {
    throw new InvariantError(`Unknown built-in ID generator "${spec.id}".`);
  }
  return idGenerators[spec.id](spec.params);
}

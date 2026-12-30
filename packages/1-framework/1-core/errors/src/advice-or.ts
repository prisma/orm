import { ifDefined } from '@internal/utils/defined';
import type { NextAction } from '@internal/utils/structured-error';

interface Advice {
  readonly fix?: string;
  readonly nextActions?: readonly NextAction[];
}

/** The advice a caller gave a factory, or the factory's own when the caller gave none. */
export function adviceOr(given: Advice | undefined, own: readonly NextAction[]): Advice {
  if (given?.fix !== undefined && given.nextActions === undefined) return { fix: given.fix };
  return { ...ifDefined('fix', given?.fix), nextActions: given?.nextActions ?? own };
}

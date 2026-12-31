import { ifDefined } from '@internal/utils/defined';
import type { NextAction } from '@internal/utils/structured-error';

interface Advice {
  readonly fix?: string;
  readonly nextActions?: readonly NextAction[];
}

/** The advice a caller gave a factory, or the factory's own when the caller gave none. */
export function adviceOr(given: Advice | undefined, own: string): Advice {
  return given?.nextActions === undefined
    ? { fix: given?.fix ?? own }
    : { ...ifDefined('fix', given.fix), nextActions: given.nextActions };
}

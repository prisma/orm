import { describe, expect, it } from 'vitest';
import { errorExtensionNoInvariantPath } from '../../src/utils/extension-path-failure';

const FROM = `sha256:${'1'.repeat(64)}`;
const HEAD = `sha256:${'2'.repeat(64)}`;

function failure(missing: readonly string[]) {
  return errorExtensionNoInvariantPath({
    spaceId: 'audit',
    fromHash: FROM,
    targetHash: HEAD,
    command: 'db migrate',
    invocation: { cwd: '/project', configPath: undefined, dbGiven: false },
    path: {
      spaceId: 'audit',
      fromHash: FROM,
      targetHash: HEAD,
      required: ['left-x', 'right-y'],
      missing,
      providedBy: [
        { invariantId: 'left-x', migrations: ['left'] },
        { invariantId: 'right-y', migrations: ['right'] },
      ],
      structuralPath: [],
    },
  });
}

describe('errorExtensionNoInvariantPath', () => {
  it('names the data changes no route of the extension migrations provides', () => {
    expect(failure(['right-y']).why).toBe(
      `The head of extension space "audit" requires data changes that no route of its migrations from the contract its contract signature names ("${FROM}") provides: "right-y".`,
    );
  });

  it('says no one route provides them all when each is on some route', () => {
    expect(failure([]).why).toBe(
      `The head of extension space "audit" requires data changes "left-x", "right-y". Each is on some route of its migrations from the contract its contract signature names ("${FROM}"), but no one route provides all of them.`,
    );
  });
});

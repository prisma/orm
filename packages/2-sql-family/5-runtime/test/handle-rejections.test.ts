import { afterEach, describe, expect, it, vi } from 'vitest';
import { handleRejections } from '../src/codecs/handle-rejections';

afterEach(() => {
  vi.unstubAllGlobals();
});

async function unhandledAfter(run: () => void): Promise<unknown[]> {
  const unhandled: unknown[] = [];
  const existing = process.listeners('unhandledRejection');
  process.removeAllListeners('unhandledRejection');
  process.on('unhandledRejection', (error) => unhandled.push(error));
  try {
    run();
    await new Promise((resolve) => setTimeout(resolve, 5));
  } finally {
    process.removeAllListeners('unhandledRejection');
    for (const listener of existing) process.on('unhandledRejection', listener);
  }
  return unhandled;
}

describe('handleRejections', () => {
  it('handles a promise of an async function when a library has replaced the global Promise', async () => {
    const failing = async () => {
      throw new Error('nobody awaits this');
    };

    expect(
      await unhandledAfter(() => {
        const rejecting = failing();
        vi.stubGlobal(
          'Promise',
          class extends Promise<unknown> {
            done() {}
          },
        );
        handleRejections([1, null, rejecting]);
        vi.unstubAllGlobals();
      }),
    ).toEqual([]);
  });

  it('does not start a query, which is sent when its `then` is called', () => {
    const then = vi.fn();
    handleRejections([{ then }]);
    expect(then).not.toHaveBeenCalled();
  });
});

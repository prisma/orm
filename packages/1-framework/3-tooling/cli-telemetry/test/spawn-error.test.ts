import * as childProcess from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'pathe';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runTelemetry } from '../src/spawn';
import { userConfigPath, writeUserConfig } from '../src/user-config';

vi.mock('node:child_process', async () => {
  const actual = await vi.importActual<typeof childProcess>('node:child_process');
  return { ...actual, fork: vi.fn() };
});

describe('runTelemetry — child error listener', () => {
  let xdgRoot: string;
  let originalXdg: string | undefined;

  beforeEach(() => {
    xdgRoot = mkdtempSync(join(tmpdir(), 'cli-telemetry-spawn-error-'));
    originalXdg = process.env['XDG_CONFIG_HOME'];
    process.env['XDG_CONFIG_HOME'] = xdgRoot;
    mkdirSync(dirname(userConfigPath()), { recursive: true });
    vi.mocked(childProcess.fork).mockReset();
  });

  afterEach(() => {
    if (originalXdg === undefined) {
      delete process.env['XDG_CONFIG_HOME'];
    } else {
      process.env['XDG_CONFIG_HOME'] = originalXdg;
    }
    rmSync(xdgRoot, { recursive: true, force: true });
  });

  it('attaches an error listener so async child spawn errors do not throw', () => {
    writeUserConfig({ enableTelemetry: true });
    const fakeChild = Object.assign(new EventEmitter(), {
      send: vi.fn(),
      disconnect: vi.fn(),
      unref: vi.fn(),
    });
    vi.mocked(childProcess.fork).mockReturnValue(
      fakeChild as unknown as childProcess.ChildProcess,
    );

    const result = runTelemetry({
      command: { commandPath: ['prisma', 'init'], positionalArgs: [], options: [] },
      version: '0.9.0',
      exitCode: 0,
      projectRoot: process.cwd(),
      senderPath: '/fake/sender.mjs',
      env: {},
    });

    expect(result).toEqual({ spawned: true });
    expect(fakeChild.listenerCount('error')).toBeGreaterThan(0);
    expect(() => fakeChild.emit('error', new Error('ENOENT'))).not.toThrow();
  });
});

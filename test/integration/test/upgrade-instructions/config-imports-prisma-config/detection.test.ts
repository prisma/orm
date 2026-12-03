import { describe, expect, it } from 'vitest';
import { detectionPatterns } from '../guide-detections';

const APP_GUIDE =
  'skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/instructions.md';

describe('the config-imports-prisma-config detection', () => {
  const matches = (content: string) =>
    detectionPatterns(APP_GUIDE, 'config-imports-prisma-config').some((pattern) =>
      pattern.test(content),
    );

  it('matches a config that imports the engine until it imports prisma/config', () => {
    expect([
      matches("import { definePrismaConfig } from '@prisma/cli-engine';"),
      matches('import { definePrismaConfig } from "@prisma/cli-engine";'),
      matches("import { definePrismaConfig } from 'prisma/config';"),
    ]).toEqual([true, true, false]);
  });

  it('does not match an engine subpath or a package that only starts with its name', () => {
    expect([
      matches("import type { CliStructuredError } from '@prisma/cli-engine/protocol';"),
      matches("import { thing } from '@prisma/cli-engine-extra';"),
    ]).toEqual([false, false]);
  });
});

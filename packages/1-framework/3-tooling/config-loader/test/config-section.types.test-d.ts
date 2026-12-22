import { expectTypeOf, test } from 'vitest';
import type { loadConfigForSections } from '../src/load';
import type { ConfigSection } from '../src/orm-section';

test('a config section is spelled as one of the named sections', () => {
  expectTypeOf<'migrations'>().toExtend<ConfigSection>();
  expectTypeOf<'migration'>().not.toExtend<ConfigSection>();
  expectTypeOf<Parameters<typeof loadConfigForSections>[1]>().toExtend<
    readonly ConfigSection[] | undefined
  >();
});

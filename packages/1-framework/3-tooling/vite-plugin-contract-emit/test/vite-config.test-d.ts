import { defineConfig as defineVite8Config, type Plugin as Vite8Plugin } from 'vite';
import { defineConfig as defineVite7Config, type Plugin as Vite7Plugin } from 'vite7';
import { expectTypeOf, test } from 'vitest';
import { prismaVitePlugin } from '../src/exports';

test('a Vite 7 config accepts the plugin', () => {
  defineVite7Config({ plugins: [prismaVitePlugin()] });
  expectTypeOf(prismaVitePlugin()).toExtend<Vite7Plugin>();
});

test('a Vite 8 config accepts the plugin', () => {
  defineVite8Config({ plugins: [prismaVitePlugin()] });
  expectTypeOf(prismaVitePlugin()).toExtend<Vite8Plugin>();
});

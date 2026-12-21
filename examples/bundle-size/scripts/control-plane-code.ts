import type { Metafile } from 'esbuild';

const CONTROL_ADAPTER_CLASS =
  /\bclass\s+([\w$]*ControlAdapter[\w$]*)|\b(?:var|let|const)\s+([\w$]*ControlAdapter[\w$]*)\s*=\s*class\b/g;

const CONTROL_ENTRY =
  /\/@prisma\/orm-[^/]+\/dist\/(?:family|adapter|target)__control(?:-adapter)?\.mjs$/;

export interface ControlPlaneCode {
  readonly controlAdapterClasses: readonly string[];
  readonly controlEntries: readonly string[];
}

export function controlPlaneCodeIn(bundle: {
  readonly code: string;
  readonly metafile: Metafile;
}): ControlPlaneCode {
  const controlAdapterClasses = new Set<string>();
  for (const match of bundle.code.matchAll(CONTROL_ADAPTER_CLASS)) {
    const name = match[1] ?? match[2];
    if (name !== undefined) controlAdapterClasses.add(name);
  }
  const controlEntries = new Set<string>();
  for (const output of Object.values(bundle.metafile.outputs)) {
    for (const [input, { bytesInOutput }] of Object.entries(output.inputs)) {
      if (bytesInOutput > 0 && CONTROL_ENTRY.test(input)) controlEntries.add(input);
    }
  }
  return {
    controlAdapterClasses: [...controlAdapterClasses].sort(),
    controlEntries: [...controlEntries].sort(),
  };
}

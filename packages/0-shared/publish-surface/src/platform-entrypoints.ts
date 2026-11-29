import { excludedSubpaths, publicShells, type ShellDefinition, type ShellName } from './shells';

export class ShellMappingError extends Error {}

interface OwningShell {
  readonly shell: ShellName;
  readonly entry: string;
  readonly subpaths: readonly string[] | undefined;
  readonly published: boolean;
}

export function buildOwnerIndex(
  shells: ReadonlyMap<ShellName, ShellDefinition>,
): Map<string, OwningShell> {
  const index = new Map<string, OwningShell>();
  for (const [shell, definition] of shells) {
    for (const pkg of definition.packages) {
      const existing = index.get(pkg.name);
      if (existing !== undefined) {
        throw new ShellMappingError(
          `${pkg.name} is mapped to both ${existing.shell} and ${shell}; ` +
            'one module may live in only one published package (ADR 242)',
        );
      }
      index.set(pkg.name, {
        shell,
        entry: pkg.entry,
        subpaths: pkg.subpaths,
        published: pkg.published !== false,
      });
    }
  }
  return index;
}

const owners: ReadonlyMap<string, OwningShell> = buildOwnerIndex(publicShells);

export function platformEntrypointOf(specifier: string): {
  shell: ShellName;
  id: string;
  published: boolean;
} {
  const [scope, pkg, ...rest] = specifier.split('/');
  const owner = owners.get(`${scope}/${pkg}`);
  if (owner === undefined) {
    throw new ShellMappingError(`${specifier} is not mapped to any published shell`);
  }
  const subpath = rest.join('/');
  const tail = [owner.entry, subpath].filter(Boolean).join('/');
  return {
    shell: owner.shell,
    id: tail === '' ? owner.shell : `${owner.shell}/${tail}`,
    published: isPublishedSubpath(owner, subpath),
  };
}

/** Whether the owning shell publishes the package's subpath `subpath` (`''` for the package root). */
function isPublishedSubpath(owner: OwningShell, subpath: string): boolean {
  if (!owner.published) return false;
  if (excludedSubpaths.some((pattern) => pattern.test(`./${subpath}`))) return false;
  return owner.subpaths === undefined || owner.subpaths.includes(subpath === '' ? '.' : subpath);
}

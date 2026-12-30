import { readFileSync } from 'node:fs';
import type { InitContribution } from '@internal/cli/init-contribution';
import { describe, expect, it } from 'vitest';
import {
  KNOWN_TARGET_PACKAGES,
  type KnownTargetPackage,
} from '../../../packages/1-framework/3-tooling/cli/src/commands/init/target-packages';
import {
  importFromProject,
  installedManifest,
} from '../../../packages/1-framework/3-tooling/cli/src/orm/project-modules';
import { integrationFixtureAppDir } from './utils/cli-test-helpers';

type PeerDependencies = Readonly<Record<string, string>>;

/**
 * The list holds what `init` needs before it has installed anything: the label the picker shows
 * and the drivers with their ranges. The contribution owns the label and the drivers' names, and the
 * published `package.json` owns the ranges.
 */
function disagreements(
  entry: KnownTargetPackage,
  contribution: InitContribution,
  peerDependencies: PeerDependencies,
): string[] {
  const drivers = Object.keys(entry.driverRanges);
  return [
    ...(contribution.label === entry.label
      ? []
      : [`label: list ${entry.label}, contribution ${contribution.label}`]),
    ...(JSON.stringify(contribution.peerPackages) === JSON.stringify(drivers)
      ? []
      : [
          `peerPackages: list ${drivers.join(', ')}, contribution ${contribution.peerPackages.join(', ')}`,
        ]),
    ...Object.entries(entry.driverRanges).flatMap(([name, range]) =>
      peerDependencies[name] === range
        ? []
        : [`${name}: list ${range}, package.json ${peerDependencies[name]}`],
    ),
    ...(contribution.configModule === `${entry.packageName}/config`
      ? []
      : [`configModule: ${contribution.configModule}, not ${entry.packageName}/config`]),
  ];
}

/**
 * The contribution `init` would load: `<package>/init` resolved through the published package's
 * exports, from a project that installs the published packages.
 */
async function publishedContribution(packageName: string): Promise<InitContribution> {
  const result = await importFromProject(integrationFixtureAppDir, `${packageName}/init`);
  if (result.kind !== 'loaded') {
    throw new Error(`${packageName}/init does not load from a project: ${result.kind}`);
  }
  return result.module['default'] as InitContribution;
}

function publishedPeerDependencies(packageName: string): PeerDependencies {
  const path = installedManifest(integrationFixtureAppDir, packageName);
  if (path === undefined) throw new Error(`${packageName} is not installed in the fixture app`);
  return JSON.parse(readFileSync(path, 'utf-8')).peerDependencies;
}

describe('the list of known target packages agrees with the published packages', () => {
  for (const entry of KNOWN_TARGET_PACKAGES) {
    it(`${entry.packageName}: label, drivers and their ranges, and config module`, async () => {
      expect(
        disagreements(
          entry,
          await publishedContribution(entry.packageName),
          publishedPeerDependencies(entry.packageName),
        ),
      ).toEqual([]);
    });
  }

  it('names each fact that disagrees', async () => {
    const [entry] = KNOWN_TARGET_PACKAGES;
    const contribution = await publishedContribution(entry.packageName);

    expect(
      disagreements(
        entry,
        {
          ...contribution,
          label: 'Other',
          peerPackages: ['other-driver'],
          configModule: 'other/config',
        },
        { pg: '^1.0.0' },
      ),
    ).toEqual([
      `label: list ${entry.label}, contribution Other`,
      'peerPackages: list pg, contribution other-driver',
      `pg: list ${entry.driverRanges.pg}, package.json ^1.0.0`,
      `configModule: other/config, not ${entry.packageName}/config`,
    ]);
  });
});

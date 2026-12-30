import { readFileSync } from 'node:fs';
import { matchesGlob } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type } from 'arktype';
import matter from 'gray-matter';
import { dirname, join } from 'pathe';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '../../../..');

const GuideChange = type({
  id: 'string',
  'detection?': {
    '+': 'reject',
    'glob?': 'string',
    'matches?': 'string[]',
    'regex?': 'string[]',
    'contains?': 'string[]',
    'anyMatch?': 'boolean',
  },
});

const GuideFrontMatter = type({ changes: GuideChange.array() });

export type GuideChange = typeof GuideChange.infer;

/** The changes the front matter of the guide at `guidePath`, relative to the repository root, lists. */
export function guideChanges(guidePath: string): readonly GuideChange[] {
  const frontMatter = GuideFrontMatter(
    matter(readFileSync(join(repoRoot, guidePath), 'utf8')).data,
  );
  if (frontMatter instanceof type.errors) throw new Error(`${guidePath}: ${frontMatter.summary}`);
  return frontMatter.changes;
}

/** Change `id` of the guide at `guidePath`. Throws when the guide has no such change. */
export function guideChange(guidePath: string, id: string): GuideChange {
  const change = guideChanges(guidePath).find((candidate) => candidate.id === id);
  if (change === undefined) throw new Error(`${guidePath} has no change ${id}`);
  return change;
}

/** The patterns of a detection, `matches` and its older name `regex` together, as they read once decoded from the YAML. */
export function patternSources(detection: Detection): readonly string[] {
  return [...(detection.matches ?? []), ...(detection.regex ?? [])];
}

/** The patterns of a change's detection, compiled with `new RegExp` as the upgrade references tell an agent to run them. Throws when the change has none. */
export function patternsOf(change: GuideChange): readonly RegExp[] {
  const patterns = change.detection === undefined ? [] : patternSources(change.detection);
  if (patterns.length === 0) throw new Error(`Change ${change.id} has no detection pattern`);
  return patterns.map((pattern) => new RegExp(pattern));
}

/** The detection patterns of change `id` of the guide at `guidePath`. Throws when the guide has no such change or it has no pattern. */
export function detectionPatterns(guidePath: string, id: string): readonly RegExp[] {
  return patternsOf(guideChange(guidePath, id));
}

export type Detection = NonNullable<GuideChange['detection']>;

/** Whether `content` is a hit of `detection`: any of its patterns, compiled with `new RegExp` and no flags, matches the whole content, or it contains any of its `contains` texts. With `anyMatch: false`, every pattern must match and every text be contained. */
export function detects(detection: Detection, content: string): boolean {
  const results = [
    ...patternSources(detection).map((pattern) => new RegExp(pattern).test(content)),
    ...(detection.contains ?? []).map((text) => content.includes(text)),
  ];
  return detection.anyMatch === false ? results.every(Boolean) : results.some(Boolean);
}

/** The paths in `files`, relative to the project root with `/` between segments, that `detection` selects and finds, sorted: its glob matches the path, no segment of the path is `node_modules`, and the content is a hit. */
export function detectionHits(
  detection: Detection,
  files: Readonly<Record<string, string>>,
): readonly string[] {
  const glob = detection.glob;
  if (glob === undefined) throw new Error('The detection has no glob');
  return Object.entries(files)
    .filter(
      ([path, content]) =>
        !path.split('/').includes('node_modules') &&
        matchesGlob(path, glob) &&
        detects(detection, content),
    )
    .map(([path]) => path)
    .sort();
}

import { execa } from 'execa';

export async function signedHash(): Promise<string | undefined> {
  const { stdout } = await execa('prisma', ['db', 'verify', '--marker-only', '--json']);
  const result = JSON.parse(stdout);
  if (result.mode !== 'marker-only') throw new Error('unexpected mode');
  return result.marker?.storageHash;
}

export function expectMigrated(result: unknown, hash: string): void {
  expect(result).toMatchObject({ ok: true, markerHash: hash, perSpace: [{ marker: { storageHash: hash } }] });
}

export async function check(): Promise<void> {
  await execa('prisma', [
    'db',
    'verify',
    '--marker-only',
  ]);
}

export async function migrated(): Promise<string> {
  const { stdout } = await execa('prisma', ['db', 'migrate', '--json']);
  const { marker, markerHash: hash } = JSON.parse(stdout);
  const ok = hash !== undefined;
  return ok ? marker.storageHash : 'none';
}

export async function stored(): Promise<string> {
  const { stdout } = await execa('prisma', ['db', 'verify', '--json']);
  const marker: { storageHash: string } = JSON.parse(stdout).marker;
  return marker.storageHash;
}

export function show(marker: { storageHash: string }): string {
  return marker.storageHash;
}

export async function signedWith(): Promise<string> {
  return execa('prisma', ['db', 'verify', '--json']).then(({ stdout }) =>
    [JSON.parse(stdout)].map(({ marker }) => marker.storageHash)[0],
  );
}

export async function typed(): Promise<string> {
  const { stdout } = await execa('prisma', ['db', 'verify', '--json']);
  const { marker }: { marker: { storageHash: string } } = JSON.parse(stdout);
  return marker.storageHash;
}

interface Out {
  marker?: { storageHash: string };
  markerHash?: string;
}

export async function report(): Promise<string[]> {
  const { stdout } = await execa('prisma', ['db', 'migrate', '--json']);
  const { perSpace }: { perSpace: Array<{ spaceId: string; marker: { storageHash: string } }> } =
    JSON.parse(stdout);
  return perSpace.map(({ marker }) => marker.storageHash);
}

export function summary({ marker, markerHash }: Out): string {
  return `${marker?.storageHash ?? markerHash}`;
}

export function withDefault(marker: string, options = { marker }): string {
  return JSON.stringify(options);
}

export function pick(ok: boolean, marker: string, other: string): string {
  return ok ?
    marker : other;
}

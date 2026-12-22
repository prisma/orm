import { describe, expect, it } from 'vitest';
import {
  driverSpecifier,
  findPrisma6OnlyTarget,
  findTargetByName,
  findTargetByProvider,
  firstInstallDrivers,
  listedTargetPackage,
  reportedTargetName,
  unlistedTargetPackage,
} from '../../../src/commands/init/target-packages';
import { MONGODB } from '../../utils/listed-drivers';

describe('the list of known target packages', () => {
  it.each([
    ['postgresql', 'postgres'],
    ['postgres', 'postgres'],
    ['mongodb', 'mongodb'],
    ['sqlite', undefined],
    ['PostgreSQL', undefined],
  ])('maps the datasource provider %s to %s', (provider, shortName) => {
    expect(findTargetByProvider(provider)?.shortName).toBe(shortName);
  });

  it.each([
    ['postgres', 'postgres'],
    ['PostgreSQL', 'postgres'],
    ['mongo', 'mongodb'],
    ['MongoDB', 'mongodb'],
    ['@prisma/orm-postgres', 'postgres'],
    ['@Prisma/orm-postgres', undefined],
    ['@internal/postgres', undefined],
    ['sqlite', undefined],
  ])('finds --target %s as %s', (value, shortName) => {
    expect(findTargetByName(value)?.shortName).toBe(shortName);
  });

  it.each([
    ['mongodb', 'mongodb'],
    ['postgresql', undefined],
    [undefined, undefined],
  ])('treats a schema with provider %s as a Prisma 6 schema of %s', (provider, shortName) => {
    expect(findPrisma6OnlyTarget(provider)?.shortName).toBe(shortName);
  });

  it('names every package by its published name', () => {
    expect(findTargetByName('postgres')?.packageName).toBe('@prisma/orm-postgres');
    expect(findTargetByName('mongodb')?.packageName).toBe('@prisma/orm-mongo');
  });

  it('reports an unlisted package by its name, with no drivers known before its install', () => {
    const target = unlistedTargetPackage('prisma-orm-somedb');

    expect(target).toEqual({ packageName: 'prisma-orm-somedb', listed: undefined });
    expect(reportedTargetName(target)).toBe('prisma-orm-somedb');
    expect(firstInstallDrivers(target)).toEqual({});
  });

  it('reports a listed package by its short name, with the drivers its entry names and their ranges', () => {
    const entry = findTargetByName('mongo');
    if (entry === undefined) throw new Error('mongo is not in the list');
    const target = listedTargetPackage(entry);

    expect(target).toEqual({ packageName: '@prisma/orm-mongo', listed: entry });
    expect(reportedTargetName(target)).toBe('mongodb');
    expect(firstInstallDrivers(target)).toEqual({ mongodb: expect.stringMatching(/^\^\d/) });
  });

  it.each([
    ['the range of the facade on disk', { mongodb: '^6.0.0' }, 'mongodb@^6.0.0'],
    ['the range in the list when the facade on disk names none', {}, MONGODB],
  ])('asks for a listed driver at %s', (_case, facadePeers, specifier) => {
    const entry = findTargetByName('mongo');
    if (entry === undefined) throw new Error('mongo is not in the list');

    expect(
      driverSpecifier(listedTargetPackage(entry), 'mongodb', new Map(Object.entries(facadePeers))),
    ).toBe(specifier);
  });

  it('asks by its name for a driver named like a member every object has', () => {
    expect(driverSpecifier(unlistedTargetPackage('prisma-orm-somedb'), 'constructor')).toBe(
      'constructor',
    );
  });

  it.each([
    ['at the range of the facade on disk', { 'somedb-driver': '^2.0.0' }, 'somedb-driver@^2.0.0'],
    ['by its name when that facade names no range', {}, 'somedb-driver'],
  ])('asks for the driver of an unlisted package %s', (_case, facadePeers, specifier) => {
    expect(
      driverSpecifier(
        unlistedTargetPackage('prisma-orm-somedb'),
        'somedb-driver',
        new Map(Object.entries(facadePeers)),
      ),
    ).toBe(specifier);
  });
});

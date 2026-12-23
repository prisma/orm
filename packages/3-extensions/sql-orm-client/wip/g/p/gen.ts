import { Collection } from '../src/collection';
import type { Contract } from '../../../test/fixtures/create-keys/generated/contract';
declare const assignments: Collection<Contract, 'Assignment'>;
type R = Parameters<typeof assignments.create>[0];
declare const project: NonNullable<R['project']>;
type PersonCb = NonNullable<R['person']>;
export function a<T extends object>(extra: T) { return assignments.create({ role: 'a', project, ...extra }); }
export function a2<T extends object>(extra: T) { return assignments.create({ role: 'a', project: (p) => p.connect({ id: 1 }), ...extra }); }
export function b<T extends { personId: number } | { person: PersonCb }>(part: T) { return assignments.create({ role: 'a', project, ...part }); }
export function c<T extends { role: string; project: typeof project }>(row: T) { return assignments.create(row); }
export function d<K extends 'personId' | 'person'>(part: Pick<Required<R>, K>) { return assignments.create({ role: 'a', project, ...part }); }
export function e<T extends { role: string }>(row: T) { return assignments.create(row); }
export function f<T extends object>(extra: T) { return assignments.create({ ...extra, role: 'a', project: (p) => p.connect({ id: 1 }) }); }
export function g<T extends { personId: number } | { person: PersonCb }>(part: T) { return assignments.create({ role: 'a', project: (p) => p.connect({ id: 1 }), ...part }); }
export function h<T extends R>(row: T) { return assignments.create({ ...row, role: 'b' }); }
export function i<K extends 'personId' | 'person'>(part: Pick<Required<R>, K>) { return assignments.create({ role: 'a', project: (p) => p.connect({ id: 1 }), ...part }); }
export function j<T extends { role: string; project: typeof project }>(rows: T[]) { return Promise.all(rows.map((row) => assignments.create(row))); }
export function k<T>(extra: T) { return assignments.create({ role: 'a', project, ...extra }); }
export function l<T extends { note?: string }>(extra: T) { return assignments.create({ role: 'a', project, ...(extra as Omit<T, 'note'>) }); }
export function m<T extends { role: string; personId: number } | { role: string; person: PersonCb }>(part: T) { return assignments.create({ project, ...part }); }
export const v03 = (x: boolean, person: PersonCb) => assignments.create(x ? { role: 'a', project } : { role: 'b', person });

import { Collection } from '../src/collection';
import type { Contract } from '../../../test/fixtures/create-keys/generated/contract';
declare const assignments: Collection<Contract, 'Assignment'>;
type R = Parameters<typeof assignments.create>[0];
declare const project: NonNullable<R['project']>;
type P = NonNullable<R['person']>;
type U = { role: string; personId: number } | { role: string; person: P };
export function n01<T extends object>(x: T) { return assignments.create({ project, ...x }); }
export function n02<T extends object>(x: T) { return assignments.create({ role: 1, project, ...x }); }
export function n03<T extends object>(x: T) { return assignments.create({ role: 'x', ...x }); }
export function n04<T extends { role: number; personId: number } | { role: string; person: P }>(x: T) { return assignments.create({ project, ...x }); }
export function n05<T extends U>(x: T) { return assignments.create({ ...x }); }
export function n06<T extends U>(x: T) { return assignments.create({ project: 1, ...x }); }
export function n07<T extends { role: string }>(x: T) { return assignments.create({ personId: 'a', project, ...x }); }
export function n08<T extends U>(x: T) { return assignments.create({ colour: 'red', project, ...x }); }

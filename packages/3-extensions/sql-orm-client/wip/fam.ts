import { Collection } from '../src/collection';
import type { Contract } from '../../../test/fixtures/create-keys/generated/contract';
declare const assignments: Collection<Contract, 'Assignment'>;
declare const tasks: Collection<Contract, 'Task'>;
declare const documents: Collection<Contract, 'Document'>;
declare const notices: Collection<Contract, 'Notice'>;
const bugs = tasks.variant('bug');
const features = tasks.variant('feature');
type R = Parameters<typeof assignments.create>[0];
type B = Parameters<typeof bugs.create>[0];
type P = NonNullable<R['person']>;
type J = NonNullable<R['project']>;
declare const project: J; declare const person: P;
declare const bugProject: NonNullable<B['project']>; declare const comments: NonNullable<B['comments']>;
declare const tickets: Collection<Contract, 'Ticket'>; declare const profiles: Collection<Contract, 'Profile'>;
type U = { role: string; personId: number } | { role: string; person: P };
export function f01<T extends U>(x: T) { return assignments.create({ project, ...x }); }
export function f02<T extends U>(x: T) { return assignments.create({ ...x, project }); }
export function f03<T extends U>(x: T) { return assignments.create({ project: (p) => p.connect({ id: 1 }), ...x }); }
export function f04<T extends { project: J; personId: number } | { project: J; person: P }>(x: T) { return assignments.create({ role: 'x', ...x }); }
export function f05<T extends { personId: number } | { person: P } | { id: number }>(x: T) { return assignments.create({ role: 'x', project, ...x }); }
export function f06<T extends { role: string; id: number } | { role: string; personId: number }>(x: T) { return assignments.create({ project, ...x }); }
export function f07<T extends { role: string } | { role: string; person: P }>(x: T) { return assignments.create({ project, personId: 1, ...x }); }
export function f08<T extends U | undefined>(x: T) { return assignments.create({ role: 'x', project, ...x }); }
export function f09<T extends U>(x: T | undefined) { return assignments.create({ role: 'x', project, ...x }); }
export function f10<T extends { role: string; project: J; personId: number } | { role: string; project: J; person: P }>(x: T) { return assignments.create(x); }
export function f11<T extends { role: string; projectId: number; personId: number } | { role: string; project: J; person: P }>(x: T) { return assignments.create(x); }
export function f12<T extends { role: string }>(x: T) { return assignments.create({ project, ...x }); }
export function f13<T extends { role: string }>(x: T) { return assignments.create({ project, personId: 1, ...x }); }
export function f14<T extends { title: string; projectId: number } | { title: string; project: typeof bugProject }>(x: T) { return bugs.create({ severity: 'x', comments, ...x }); }
export function f15<T extends { projectId: number } | { project: typeof bugProject }>(x: T) { return bugs.create({ title: 'x', severity: 'x', comments, ...x }); }
export function f16<T extends { severity: string } | { severity: string; id: number }>(x: T) { return bugs.create({ title: 'x', project: bugProject, ...x }); }
export function f17<T extends { priority: number; projectId: number } | { priority: number; project: typeof bugProject }>(x: T) { return features.create({ title: 'x', comments, ...x }); }
export function f18<T extends { title: string; id: number } | { title: string }>(x: T) { return notices.create({ project, ...x }); }
export function f19<T extends { title: string }, S extends { tenantId: number } | { tenantId: number; id: number }>(x: T, y: S) { return documents.create({ folderNumber: 1, sheets: (s) => s.create([{}]), ...x, ...y }); }
export function f20<T extends U>(xs: readonly T[]) { return Promise.all(xs.map((x) => assignments.create({ project, ...x }))); }
export function f21<K extends keyof R>(x: Pick<R, K>) { return assignments.create({ role: 'x', project, ...x }); }
export function f22<T extends Partial<R>>(x: T) { return assignments.create({ role: 'x', project, ...x }); }
export function f23<T extends R>(x: T) { return assignments.create({ ...x, role: 'x' }); }
export function f24<T extends R>(x: T) { return assignments.create({ ...x, project }); }
export function f25<T extends B>(x: T) { return bugs.create({ ...x, title: 'x' }); }
export function f26<T extends B>(x: T) { return bugs.create(x); }
export function f27<T extends Omit<R, 'role'>>(x: T) { return assignments.create({ role: 'x', project, ...x }); }
export function f28<T extends U>(x: T) { const row = { project, ...x }; return assignments.create(row); }
export function f29<T extends 'a' | 'b'>(role: T) { return assignments.create({ role, project, personId: 1 }); }
export function f30<T extends U>(x: T) { return assignments.create({ project, ...x, id: 5 }); }
export function f31<T extends { a: U }>(x: T) { return assignments.create({ project, ...x.a }); }
export function f32<T extends { a: U }>(x: T) { return assignments.create({ project, ...x['a' as const] }); }
export function f33<T extends keyof M>(x: M[T]) { return assignments.create({ project, ...x }); }
interface M { one: { role: string; personId: number }; two: { role: string; person: P } }
export function f34<T extends U>(x: Readonly<T>) { return assignments.create({ project, ...x }); }
export function f35<T extends { note?: string }>(x: T) { return assignments.create({ role: 'x', project, person, ...x }); }
export function f36<T>(x: T) { return assignments.create({ role: 'x', project, person, ...x }); }
export function f38<T extends { role: string } | { role: string; person: P }>(x: T) { return assignments.create({ project, person, personId: 1, ...x }); }
export function f39<T extends { subject: string } | { subject: string; assigneeId: number }>(x: T) { return tickets.create({ project: (p) => p.connect({ id: 1 }), ...x }); }
export function f40<T extends { bio: string; personId: number } | { bio: string; person: P }>(x: T) { return profiles.create({ badges: (b) => b.create([{ label: 'x' }]), ...x }); }
export function f41<T extends { title: string } | { title: string; id: number }, S extends { severity: string } | { severity: string; id: number }>(x: T, y: S) { return bugs.create({ project: bugProject, ...x, ...y }); }
export function f42<T extends U>(x: T) { return assignments.create({ project, ...x }, (meta) => { void meta; }); }

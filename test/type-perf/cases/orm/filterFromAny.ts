import { orm } from '../client';

type IsAny<T> = 0 extends 1 & T ? true : false;

/** `with` must not turn a function that returns `any` into an `any` result. Its overloads rely on the order in which TypeScript compares them, so this does not compile on a compiler that changes it. */
export async function filterFromAny(body: ReturnType<typeof JSON.parse>) {
  const users = orm.User0.with((rows) => body.id && rows.where({ id: body.id }));
  const typed: IsAny<typeof users> = false;
  return { typed, rows: await users.all() };
}

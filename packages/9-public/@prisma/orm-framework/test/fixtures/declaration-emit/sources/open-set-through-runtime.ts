import type postgres from '@prisma/orm-postgres/runtime';

type Middleware = NonNullable<Parameters<typeof postgres>[0]['middleware']>[number];
type ActivityContext = Parameters<NonNullable<Middleware['activityStarted']>>[1];

export function activityScope(context: ActivityContext) {
  return context.scope;
}

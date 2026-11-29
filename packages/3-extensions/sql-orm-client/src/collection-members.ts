/**
 * The members of a collection's class that its type keeps beside the reducers. A member whose name is one of `MembersAnOperationMayTake`, a member added after the reserved list, gives way to a reducer of the same name, as it does at run time.
 */
export type CollectionMembers<Base, Reducers, MembersAnOperationMayTake extends string> = [
  MembersAnOperationMayTake,
] extends [never]
  ? Base
  : Omit<Base, MembersAnOperationMayTake> & {
      [K in Exclude<MembersAnOperationMayTake & keyof Base, keyof Reducers>]: Base[K];
    };

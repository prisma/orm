export type NamedConstraintSpec<Name extends string | undefined = string | undefined> = {
  readonly name?: Name;
};

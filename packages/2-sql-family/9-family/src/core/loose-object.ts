export type Loose = Readonly<Record<string, unknown>>;

export function isLoose(value: unknown): value is Loose {
  return typeof value === 'object' && value !== null;
}

export function child(value: unknown, key: string): Loose | undefined {
  if (!isLoose(value)) return undefined;
  const found = value[key];
  return isLoose(found) ? found : undefined;
}

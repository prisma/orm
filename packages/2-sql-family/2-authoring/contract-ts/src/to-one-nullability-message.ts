export function requiredOverNullableMessage(location: string): string {
  return `${location} is required but a local field it joins on is nullable`;
}

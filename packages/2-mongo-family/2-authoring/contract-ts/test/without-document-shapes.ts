/** `collections` without their `documentShapes`, for tests about their other settings; `contract-builder.document-shapes.test.ts` covers the shapes. */
export function withoutDocumentShapes(
  collections: Readonly<Record<string, object>> | undefined,
): Record<string, object> {
  return Object.fromEntries(
    Object.entries(collections ?? {}).map(([name, collection]) => [
      name,
      Object.fromEntries(Object.entries(collection).filter(([key]) => key !== 'documentShapes')),
    ]),
  );
}

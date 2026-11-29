import type { SchemaLabelPart, SchemaLabelPartRole } from '@internal/framework-components/control';
import type { Span } from '@prisma/cli-engine';

const PART_TONES: Readonly<Record<SchemaLabelPartRole, NonNullable<Span['tone']>>> = {
  title: 'emphasis',
  keyword: 'muted',
  name: 'identifier',
  detail: 'muted',
};

/** A label part as a span, in the tone of its role; a role this release does not tone has none. */
export function partSpan(part: SchemaLabelPart): Span {
  const tone =
    part.role !== undefined && Object.hasOwn(PART_TONES, part.role)
      ? PART_TONES[part.role]
      : undefined;
  return tone === undefined ? { text: part.text } : { text: part.text, tone };
}

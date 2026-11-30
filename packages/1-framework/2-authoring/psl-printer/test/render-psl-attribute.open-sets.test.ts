import { describe, expect, it } from 'vitest';
import { renderPslAttribute } from '../src/ast-to-print-document';
import { attr, span } from './print-psl-from-ast.helpers';

describe('renderPslAttribute', () => {
  it('treats an argument of a kind its own release cannot produce as a bug', () => {
    const argument = { kind: '%future added value', value: 'x', span: span(0) } as const;
    expect(() => renderPslAttribute(attr('field', 'default', [argument], 0))).toThrow(
      'An attribute argument has the kind "%future added value".',
    );
  });
});

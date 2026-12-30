import { strictEqual } from 'node:assert/strict';
import { describe, it } from 'node:test';
import { rewrite } from './platform-internal-names.mjs';

describe('platform-internal-names', () => {
  it('renames an imported workspace name and its path, and the marker field everywhere', () => {
    strictEqual(
      rewrite(
        "import { InternalError } from '@internal/utils/internal-error';\nthrow new InternalError('x');\nif ('isPrismaInternalError' in e) {}\n",
      ),
      "import { InvariantError } from '@internal/utils/invariant-error';\nthrow new InvariantError('x');\nif ('isPrismaInvariantError' in e) {}\n",
    );
  });

  it('leaves a name the file declares itself', () => {
    const own = 'export class InternalError extends Error {}\n';
    strictEqual(rewrite(own), own);
  });

  it('renames the Supabase seam members in a subclass of the runtime', () => {
    strictEqual(
      rewrite(
        'class R extends SqlRuntimeBase {\n  f() { return this.beginTransactionOn(c, o); }\n}\n',
      ),
      'class R extends SqlRuntimeBase {\n  f() { return this.ea_beginTransactionOn(c, o); }\n}\n',
    );
  });
});

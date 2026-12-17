import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import {
  checkDescription,
  failureMessage,
  KINDS,
  run,
  SECTION_TEMPLATE,
} from './kind-of-change.mjs';

const tick = (label) => SECTION_TEMPLATE.replace(`- [ ] **${label}**`, `- [x] **${label}**`);

describe('checkDescription', () => {
  it('finds no section in a description without one', () => {
    assert.deepEqual(checkDescription('## Summary\n\nFixes a thing.'), {
      section: false,
      kinds: [],
      rejectsInput: false,
    });
  });

  it('finds no section in an empty description', () => {
    assert.deepEqual(checkDescription(null), { section: false, kinds: [], rejectsInput: false });
  });

  it('finds the section but no kind when nothing is ticked', () => {
    assert.deepEqual(checkDescription(SECTION_TEMPLATE), {
      section: true,
      kinds: [],
      rejectsInput: false,
    });
  });

  it('reads each ticked kind', () => {
    for (const { label } of KINDS) {
      assert.deepEqual(checkDescription(tick(label)).kinds, [label]);
    }
  });

  it('reads several ticked kinds, with either case of x', () => {
    const body = tick('Addition').replace('- [ ] **Bug fix**', '- [X] **Bug fix**');
    assert.deepEqual(checkDescription(body).kinds, ['Addition', 'Bug fix']);
  });

  it('does not count the rejects-input box as a kind', () => {
    const result = checkDescription(tick('Rejects input that an earlier release accepted'));
    assert.deepEqual(result, { section: true, kinds: [], rejectsInput: true });
  });

  it('reads a kind written without bold or detail', () => {
    const body = '## Kind of change\n\n* [x] bug fix\n- [x] Security fix';
    assert.deepEqual(checkDescription(body).kinds, ['Bug fix', 'Security fix']);
  });

  it('does not take a longer word for a label', () => {
    assert.deepEqual(checkDescription('## Kind of change\n\n- [x] Additions galore').kinds, []);
  });

  it('ignores ticked boxes in other sections, comments and code blocks', () => {
    const body = [
      '## Checklist',
      '',
      '- [x] **Bug fix**',
      '',
      '## Kind of change',
      '',
      '<!-- - [x] **Addition** -->',
      '```markdown',
      '- [x] **Security fix**',
      '```',
      '- [ ] **Breaking change**',
      '',
      '## Notes',
      '',
      '- [x] **Dropped support**',
    ].join('\n');
    assert.deepEqual(checkDescription(body), { section: true, kinds: [], rejectsInput: false });
  });

  it('keeps reading the section past a third-level heading', () => {
    const body = '## Kind of change\n\n### Why\n\n- [x] **Addition**: a flag.';
    assert.deepEqual(checkDescription(body).kinds, ['Addition']);
  });

  it('reads a description written with Windows line endings', () => {
    assert.deepEqual(checkDescription(tick('Bug fix').replace(/\n/g, '\r\n')).kinds, ['Bug fix']);
  });
});

describe('failureMessage', () => {
  it('asks for the section when it is missing, and shows it', () => {
    const message = failureMessage({ section: false });
    assert.match(message, /has no "## Kind of change" section/);
    assert.ok(message.includes(SECTION_TEMPLATE));
  });

  it('asks for a tick when the section has none', () => {
    assert.match(failureMessage({ section: true }), /ticks no kind of change/);
  });
});

describe('run', () => {
  const event = (body, login = 'someone') => ({ pull_request: { body, user: { login } } });

  it('fails until a kind is ticked, then passes', () => {
    assert.equal(run({ event: event('## Summary\n\nA change.') }).ok, false);
    assert.equal(run({ event: event(SECTION_TEMPLATE) }).ok, false);
    assert.deepEqual(run({ event: event(tick('Bug fix')) }), {
      ok: true,
      message: 'Kind of change: Bug fix.',
    });
  });

  it('skips pull requests opened by bot accounts', () => {
    const result = run({ event: event('Bumps a dependency.', 'dependabot[bot]') });
    assert.equal(result.ok, true);
    assert.match(result.message, /dependabot\[bot\] is a bot account/);
  });
});

describe('the pull request template', () => {
  it('has the section exactly as the check describes it', () => {
    const template = readFileSync(
      new URL('../../PULL_REQUEST_TEMPLATE.md', import.meta.url),
      'utf8',
    ).replace(/<!--[\s\S]*?-->\n*/g, '');
    assert.ok(template.includes(SECTION_TEMPLATE), 'the template section differs from the check');
  });
});

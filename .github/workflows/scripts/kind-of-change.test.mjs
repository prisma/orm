import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import {
  CUTOFF,
  checkDescription,
  failureMessage,
  KINDS,
  REJECTS_INPUT,
  run,
  SECTION_TEMPLATE,
} from './kind-of-change.mjs';

const tickIn = (body, label) => body.replace(`- [ ] **${label}**`, `- [x] **${label}**`);
const tick = (...labels) => labels.reduce(tickIn, SECTION_TEMPLATE);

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
    const body = tick('New feature').replace('- [ ] **Bug fix**', '- [X] **Bug fix**');
    assert.deepEqual(checkDescription(body).kinds, ['New feature', 'Bug fix']);
  });

  it('does not count the rejects-input box as a kind', () => {
    const result = checkDescription(tick(REJECTS_INPUT.label));
    assert.deepEqual(result, { section: true, kinds: [], rejectsInput: true });
  });

  it('reads a kind written without bold or detail', () => {
    const body = '## Kind of change\n\n* [x] bug fix\n- [x] Security fix';
    assert.deepEqual(checkDescription(body).kinds, ['Bug fix', 'Security fix']);
  });

  it('does not take a longer word for a label', () => {
    assert.deepEqual(checkDescription('## Kind of change\n\n- [x] Bug fixes galore').kinds, []);
  });

  it('ignores ticked boxes in other sections, comments and code blocks', () => {
    const body = [
      '## Checklist',
      '',
      '- [x] **Bug fix**',
      '',
      '## Kind of change',
      '',
      '<!-- - [x] **New feature** -->',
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

  it('ignores boxes inside a comment that spans lines', () => {
    const body = '## Kind of change\n\n<!--\n- [x] **New feature**\n-->\n- [ ] **Bug fix**';
    assert.deepEqual(checkDescription(body).kinds, []);
  });

  it('does not close a code block on a fence line with text after its marker', () => {
    const body = [
      '## Kind of change',
      '',
      '```',
      '```not-a-close',
      '- [x] **Security fix**',
      '```',
      '- [x] **Bug fix**',
    ].join('\n');
    assert.deepEqual(checkDescription(body).kinds, ['Bug fix']);
  });

  it('does not start a comment inside a code block', () => {
    const body = [
      '## Kind of change',
      '',
      '```html',
      '<!-- an example',
      '```',
      '- [x] **Bug fix**',
      '',
      '## Notes',
      '',
      '--> after',
    ].join('\n');
    assert.deepEqual(checkDescription(body).kinds, ['Bug fix']);
  });

  it('does not close a longer fence with a shorter one', () => {
    const body = '## Kind of change\n\n````\n```\n- [x] **Security fix**\n````\n- [x] **Bug fix**';
    assert.deepEqual(checkDescription(body).kinds, ['Bug fix']);
  });

  it('does not close a backtick fence with a tilde fence', () => {
    const body = '## Kind of change\n\n```\n~~~\n- [x] **Security fix**\n```\n- [x] **Bug fix**';
    assert.deepEqual(checkDescription(body).kinds, ['Bug fix']);
  });

  it('does not start a comment inside inline code', () => {
    const body = 'We now escape `<!--` in output.\n\n' + tick('Bug fix');
    assert.deepEqual(checkDescription(body).kinds, ['Bug fix']);
  });

  it('does not start a comment inside a code span of several backticks', () => {
    const body = 'Summary: `` <!-- x` ``\n\n' + tick('Bug fix');
    assert.deepEqual(checkDescription(body).kinds, ['Bug fix']);
  });

  it('ends a comment at its first --> even when a backtick precedes it', () => {
    const body = '<!-- ` --> `example`\n\n' + tick('Bug fix');
    assert.deepEqual(checkDescription(body).kinds, ['Bug fix']);
  });

  it('treats a backtick with no partner as text', () => {
    const body = '## Kind of change\n\nit`s <!--\n- [x] **Security fix**\n-->\n- [x] **Bug fix**';
    assert.deepEqual(checkDescription(body).kinds, ['Bug fix']);
  });

  it('does not start a comment on the line that opens a fence', () => {
    const body = '```html <!--\n<p>Example</p>\n```\n' + tick('Bug fix') + '\n<!-- note -->';
    assert.deepEqual(checkDescription(body).kinds, ['Bug fix']);
  });

  it('keeps reading the section past a third-level heading', () => {
    const body = '## Kind of change\n\n### Why\n\n- [x] **New feature**: a flag.';
    assert.deepEqual(checkDescription(body).kinds, ['New feature']);
  });

  it('reads a description written with Windows line endings', () => {
    assert.deepEqual(checkDescription(tick('Bug fix').replace(/\n/g, '\r\n')).kinds, ['Bug fix']);
  });
});

describe('failureMessage', () => {
  it('asks for the section when it is missing, and shows it', () => {
    const message = failureMessage({ section: false, kinds: [], rejectsInput: false });
    assert.match(message, /has no "## Kind of change" section/);
    assert.ok(message.includes(SECTION_TEMPLATE));
  });

  it('asks for a tick when the section has none', () => {
    const message = failureMessage({ section: true, kinds: [], rejectsInput: false });
    assert.match(message, /ticks no kind of change/);
  });

  it('says that editing the description runs the check again', () => {
    const message = failureMessage({ section: false, kinds: [], rejectsInput: false });
    assert.match(message, /Editing the description runs this check again/);
  });
});

describe('run', () => {
  const after = '2026-12-19T10:00:00Z';
  const before = '2026-12-17T10:00:00Z';
  const event = (body, { login = 'someone', created = after } = {}) => ({
    pull_request: { body, user: { login }, created_at: created },
  });

  it('fails until a kind is ticked, then passes', () => {
    assert.equal(run({ event: event('## Summary\n\nA change.') }).ok, false);
    assert.equal(run({ event: event(SECTION_TEMPLATE) }).ok, false);
    assert.deepEqual(run({ event: event(tick('Bug fix')) }), {
      ok: true,
      message: 'Kind of change: Bug fix.',
    });
  });

  it('fails when only the rejects-input box is ticked, and says a kind is needed too', () => {
    const result = run({ event: event(tick(REJECTS_INPUT.label)) });
    assert.equal(result.ok, false);
    assert.match(result.message, /in addition to a kind of change, not instead of one/);
    assert.equal(run({ event: event(tick('Bug fix', REJECTS_INPUT.label)) }).ok, true);
  });

  it('fails when no change to behaviour is ticked with a kind or with rejected input', () => {
    const withKind = run({ event: event(tick('No change to behaviour', 'Bug fix')) });
    assert.equal(withKind.ok, false);
    assert.match(withKind.message, /ticks "No change to behaviour" together with "Bug fix"/);
    const withRejects = run({
      event: event(tick('No change to behaviour', REJECTS_INPUT.label)),
    });
    assert.equal(withRejects.ok, false);
    assert.match(withRejects.message, /together with "Rejects input/);
    assert.equal(run({ event: event(tick('No change to behaviour')) }).ok, true);
  });

  it('skips pull requests opened by bot accounts', () => {
    const result = run({ event: event('Bumps a dependency.', { login: 'dependabot[bot]' }) });
    assert.equal(result.ok, true);
    assert.match(result.message, /dependabot\[bot\] is a bot account/);
  });

  it('passes, with a notice, a pull request opened before the cutoff that has no section', () => {
    const result = run({ event: event('## Summary\n\nOld.', { created: before }) });
    assert.equal(result.ok, true);
    assert.equal(result.notice, true);
    assert.ok(result.message.includes(CUTOFF));
    assert.ok(result.message.includes(SECTION_TEMPLATE));
  });

  it('checks a pull request opened before the cutoff once it has the section', () => {
    assert.equal(run({ event: event(SECTION_TEMPLATE, { created: before }) }).ok, false);
    assert.equal(run({ event: event(tick('Bug fix'), { created: before }) }).ok, true);
  });
});

describe('the pull request template', () => {
  const template = readFileSync(new URL('../../PULL_REQUEST_TEMPLATE.md', import.meta.url), 'utf8');

  it('reads a kind ticked in the template as an author fills it in', () => {
    assert.deepEqual(checkDescription(tickIn(template, 'Bug fix')), {
      section: true,
      kinds: ['Bug fix'],
      rejectsInput: false,
    });
  });

  it('has the section exactly as the check describes it', () => {
    const section = template.replace(/<!--[\s\S]*?-->\n*/g, '');
    assert.ok(section.includes(SECTION_TEMPLATE), 'the template section differs from the check');
  });
});

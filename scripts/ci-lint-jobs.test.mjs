import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import matter from 'gray-matter';

function expression(value) {
  return ['$', '{{ ', value, ' }}'].join('');
}

const ci = matter(
  `---\n${readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8')}\n---`,
).data;
const lint = ci.jobs.lint;
const [resultStep] = lint.steps;

function runResultStep(failed) {
  return spawnSync('bash', ['-e', '-c', resultStep.run], {
    encoding: 'utf8',
    env: { ...process.env, RESULTS: '{}', FAILED: failed },
  });
}

describe('the required Lint check', () => {
  it('waits for every lint job', () => {
    const lintJobs = Object.keys(ci.jobs).filter((id) => id.startsWith('lint-'));
    assert.equal(lint.name, 'Lint');
    assert.deepEqual([...lint.needs].sort(), lintJobs.sort());
  });

  it('reports even when a lint job fails or is cancelled', () => {
    assert.equal(lint.if, expression('always()'));
    assert.equal(resultStep.if, expression('always()'));
  });

  it('fails unless every lint job succeeded', () => {
    assert.equal(
      resultStep.env.FAILED,
      expression(
        "contains(needs.*.result, 'failure') || contains(needs.*.result, 'cancelled') || contains(needs.*.result, 'skipped')",
      ),
    );
    assert.notEqual(runResultStep('true').status, 0);
    assert.equal(runResultStep('false').status, 0);
  });
});

import { match, strictEqual } from 'node:assert/strict';
import { describe, it } from 'node:test';
import { budgetEditViolation } from './protect-type-perf-budgets.mjs';

const cwd = '/repo';

function editTool(toolName, filePath) {
  return { tool_name: toolName, tool_input: { file_path: filePath }, cwd };
}

function bash(command) {
  return { tool_name: 'Bash', tool_input: { command }, cwd };
}

describe('budgetEditViolation with editing tools', () => {
  for (const toolName of ['Edit', 'Write', 'MultiEdit']) {
    it(`blocks ${toolName} on the budget file by absolute path`, () => {
      match(
        budgetEditViolation(editTool(toolName, '/repo/test/type-perf/budgets.json')),
        /budgets\.json/,
      );
    });
  }

  it('blocks an edit by a path relative to the working directory', () => {
    match(budgetEditViolation(editTool('Edit', 'test/type-perf/budgets.json')), /budgets\.json/);
  });

  it('blocks an edit from a subdirectory that reaches the budget file', () => {
    match(
      budgetEditViolation({
        tool_name: 'Edit',
        tool_input: { file_path: '../budgets.json' },
        cwd: '/repo/test/type-perf/cases',
      }),
      /budgets\.json/,
    );
  });

  it('blocks an edit of the budget file in another worktree', () => {
    match(
      budgetEditViolation(editTool('Write', '/elsewhere/worktree/test/type-perf/budgets.json')),
      /budgets\.json/,
    );
  });

  it('blocks a notebook edit tool given the budget file', () => {
    match(
      budgetEditViolation({
        tool_name: 'NotebookEdit',
        tool_input: { notebook_path: '/repo/test/type-perf/budgets.json' },
        cwd,
      }),
      /budgets\.json/,
    );
  });

  it('allows an edit of another file in the type-perf package', () => {
    strictEqual(budgetEditViolation(editTool('Edit', '/repo/test/type-perf/baseline.json')), null);
  });

  it('allows an edit of a file named budgets.json elsewhere', () => {
    strictEqual(budgetEditViolation(editTool('Edit', '/repo/examples/budgets.json')), null);
  });
});

describe('budgetEditViolation with Bash', () => {
  const blocked = [
    'echo "{}" > test/type-perf/budgets.json',
    'jq ".orm.first = 1" test/type-perf/budgets.json > /tmp/b && mv /tmp/b test/type-perf/budgets.json',
    'cat new.json >> test/type-perf/budgets.json',
    'echo x | tee test/type-perf/budgets.json',
    'cp /tmp/budgets.json test/type-perf/budgets.json',
    "sed -i 's/100/200/' test/type-perf/budgets.json",
    "perl -pi -e 's/100/200/' test/type-perf/budgets.json",
    'git checkout main -- test/type-perf/budgets.json',
    'git restore test/type-perf/budgets.json',
    `node -e "require('fs').writeFileSync('test/type-perf/budgets.json', '{}')"`,
    'python3 rewrite.py test/type-perf/budgets.json',
    'cd test/type-perf && echo "{}" > budgets.json',
    'rm test/type-perf/budgets.json',
    'echo "{}" 2>&1 > test/type-perf/budgets.json',
  ];
  for (const command of blocked) {
    it(`blocks: ${command}`, () => {
      match(budgetEditViolation(bash(command)), /budgets\.json/);
    });
  }

  const allowed = [
    'cat test/type-perf/budgets.json',
    'jq ".orm" test/type-perf/budgets.json',
    'grep first test/type-perf/budgets.json | head -5',
    'git diff test/type-perf/budgets.json',
    'git log -p -- test/type-perf/budgets.json',
    'git add test/type-perf/budgets.json && git commit -m "lower type budgets"',
    'pnpm build && pnpm test',
    'git commit -m "test/type-perf/budgets.json lowered" 2>&1 | tail -3',
    'jq ".orm" test/type-perf/budgets.json > /dev/null',
    'cat test/type-perf/budgets.json 2>/dev/null',
    'echo "{}" > test/type-perf/baseline.json',
  ];
  for (const command of allowed) {
    it(`allows: ${command}`, () => {
      strictEqual(budgetEditViolation(bash(command)), null);
    });
  }
});

describe('budgetEditViolation with other tools', () => {
  it('allows reading the budget file', () => {
    strictEqual(
      budgetEditViolation({
        tool_name: 'Read',
        tool_input: { file_path: '/repo/test/type-perf/budgets.json' },
        cwd,
      }),
      null,
    );
  });
});

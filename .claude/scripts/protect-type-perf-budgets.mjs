#!/usr/bin/env node

import { resolve } from 'node:path';
import { text } from 'node:stream/consumers';
import { fileURLToPath } from 'node:url';

export const BUDGET_FILE = 'test/type-perf/budgets.json';

const BUDGET_FILE_NAME = 'budgets.json';

const REASON = `${BUDGET_FILE} holds the type-checking budgets and is written only by the type-perf tooling or by a person. Bring the case back under its budget by reducing its instantiations; if that is not possible, stop and ask the operator to raise the budget.`;

const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

const READ_ONLY_COMMANDS = new Set([
  'bat',
  'cat',
  'cmp',
  'diff',
  'file',
  'grep',
  'head',
  'jq',
  'less',
  'ls',
  'more',
  'rg',
  'stat',
  'tail',
  'wc',
]);

const ALLOWED_GIT_SUBCOMMANDS = new Set([
  'add',
  'blame',
  'commit',
  'diff',
  'grep',
  'log',
  'ls-files',
  'show',
  'status',
]);

function isBudgetPath(filePath, cwd) {
  const absolute = resolve(cwd ?? process.cwd(), filePath).replaceAll('\\', '/');
  return absolute.endsWith(`/${BUDGET_FILE}`);
}

function commandWords(segment) {
  const words = segment.trim().split(/\s+/);
  const firstCommandWord = words.findIndex((word) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(word));
  return firstCommandWord === -1 ? [] : words.slice(firstCommandWord);
}

const HARMLESS_REDIRECT = /\d*>&\d+|\d*>{1,2}\s*\/dev\/null\b/g;

function isReadOnlySegment(segment) {
  if (segment.replace(HARMLESS_REDIRECT, '').includes('>')) return false;
  const [command, subcommand] = commandWords(segment);
  if (command === undefined) return false;
  if (command === 'git') return ALLOWED_GIT_SUBCOMMANDS.has(subcommand);
  return READ_ONLY_COMMANDS.has(command);
}

function bashViolation(command) {
  if (!command.includes(BUDGET_FILE_NAME)) return null;
  const segments = command.split(/&&|\|\||[;|\n]/);
  const writes = segments.some(
    (segment) => segment.includes(BUDGET_FILE_NAME) && !isReadOnlySegment(segment),
  );
  return writes ? REASON : null;
}

export function budgetEditViolation(input) {
  const toolName = input.tool_name;
  const toolInput = input.tool_input ?? {};
  if (EDIT_TOOLS.has(toolName)) {
    const filePath = toolInput.file_path ?? toolInput.notebook_path;
    return typeof filePath === 'string' && isBudgetPath(filePath, input.cwd) ? REASON : null;
  }
  if (toolName === 'Bash') {
    return bashViolation(toolInput.command ?? '');
  }
  return null;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const reason = budgetEditViolation(JSON.parse(await text(process.stdin)));
  if (reason !== null) {
    console.log(JSON.stringify({ decision: 'block', reason }));
  }
}

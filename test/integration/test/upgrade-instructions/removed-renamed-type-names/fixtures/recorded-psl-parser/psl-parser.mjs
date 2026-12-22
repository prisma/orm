/**
 * Stands in for the PSL parser of `@prisma/orm-framework`: it gives the answers the parser of 8.0.0-rc.30 gave the script for the fixtures, from `answers.json`, and throws for a question that is not recorded.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const answers = JSON.parse(readFileSync(new URL('./answers.json', import.meta.url), 'utf8'));

function recorded(kind, question) {
  const key = createHash('sha256').update(JSON.stringify(question)).digest('hex').slice(0, 16);
  const answer = answers[kind][key];
  if (answer === undefined) {
    throw new Error(`No recorded ${kind} answer for ${JSON.stringify(question)}`);
  }
  return answer;
}

class Block {
  constructor(keyword) {
    this.text = keyword;
  }
  descendants() {}
  keyword() {
    return this;
  }
}

class TypeName {
  constructor({ path, start, length }) {
    this.syntax = this;
    this.written = path;
    this.lastToken = { offset: start, textLength: length };
  }
  descendants() {}
  name() {
    return this;
  }
  path() {
    return this.written;
  }
  segments() {
    return [{ token: () => this.lastToken }];
  }
}

const castTo = (type) => ({ cast: (node) => (node instanceof type ? node : undefined) });

export const GenericBlockDeclarationAst = castTo(Block);
export const TypeAnnotationAst = castTo(TypeName);
export const EMPTY_DATA_TYPES = {};

export function parse(text) {
  const { blocks, types } = recorded('parse', text);
  const names = types.map((type) => new TypeName(type));
  const nodes = [...blocks.map((keyword) => new Block(keyword)), ...names];
  const sources = (files) => ({ files, merge: (...rest) => sources([files, ...rest.map((s) => s.files)].flat()) });
  return {
    document: { syntax: { descendants: () => nodes } },
    sources: sources([{ text, names }]),
  };
}

export function buildSymbolTable({ sources, defaultNamespaceId }) {
  return { symbolTable: { sources, defaultNamespaceId } };
}

export function createBinder({ symbolTable: { sources, defaultNamespaceId }, context }) {
  const resolutions = recorded('bind', {
    defaultNamespaceId,
    types: context.authoringContributions.type,
    texts: sources.files.map(({ text }) => text),
  });
  const byName = new Map(
    sources.files.flatMap(({ names }, file) =>
      names.map((name, index) => [name, resolutions[file][index]]),
    ),
  );
  return {
    binder: {
      symbolForNode(name) {
        const resolution = byName.get(name);
        if (resolution === null) return undefined;
        return { kind: resolution.kind, symbol: { path: resolution.path } };
      },
    },
  };
}

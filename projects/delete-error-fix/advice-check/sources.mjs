import { execFileSync } from 'node:child_process';
import { dirname, join, normalize } from 'node:path/posix';
import ts from 'typescript';

const SOURCE_FILE = /^packages\/.+\/src\/.+\.tsx?$/;
const PACKAGE_FILE = /^packages\/.+\/package\.json$/;

/** The text of every source file and package.json under `packages/` at a commit, by path. */
export function filesAtCommit(commit, cwd) {
  const git = (args, input) =>
    execFileSync('git', args, {
      cwd,
      input,
      maxBuffer: 1024 ** 3,
      stdio: ['pipe', 'pipe', 'inherit'],
    });
  const entries = git(['ls-tree', '--full-tree', '-r', commit, '--', 'packages'])
    .toString()
    .split('\n')
    .map((line) => /^100\d+ blob (\w+)\t(.+)$/.exec(line))
    .filter(
      (entry) => entry !== null && (SOURCE_FILE.test(entry[2]) || PACKAGE_FILE.test(entry[2])),
    );
  const batch = git(['cat-file', '--batch'], `${entries.map(([, hash]) => hash).join('\n')}\n`);
  const files = new Map();
  let at = 0;
  for (const [, , path] of entries) {
    const headerEnd = batch.indexOf(10, at);
    const size = Number(batch.subarray(at, headerEnd).toString().split(' ')[2]);
    files.set(path, batch.subarray(headerEnd + 1, headerEnd + 1 + size).toString());
    at = headerEnd + 1 + size + 1;
  }
  return files;
}

/** The sources of one version of the repository: parsed on demand, with imports followed from file to file. */
export class Sources {
  #texts;
  #parsed = new Map();
  #packageDirs = new Map();
  #tops = new Map();

  constructor(files) {
    this.#texts = new Map([...files].filter(([path]) => !path.endsWith('package.json')));
    for (const [path, text] of files) {
      if (!path.endsWith('package.json')) continue;
      const name = /"name":\s*"([^"]+)"/.exec(text)?.[1];
      if (name !== undefined) this.#packageDirs.set(name, dirname(path));
    }
  }

  /** The parsed files whose text matches `pattern`. */
  matching(pattern) {
    return [...this.#texts]
      .filter(([, text]) => pattern.test(text))
      .map(([path]) => this.file(path));
  }

  has(path) {
    return this.#texts.has(path);
  }

  file(path) {
    let file = this.#parsed.get(path);
    if (file === undefined) {
      file = ts.createSourceFile(path, this.#texts.get(path), ts.ScriptTarget.Latest, true);
      this.#parsed.set(path, file);
    }
    return file;
  }

  /** The file an import in `from` names, or undefined for a package outside the repository. */
  resolve(from, specifier) {
    if (specifier.startsWith('.')) {
      return this.#first([normalize(join(dirname(from), specifier))]);
    }
    const [scope, name, ...rest] = specifier.split('/');
    const dir = this.#packageDirs.get(`${scope}/${name}`);
    if (dir === undefined) return undefined;
    const entry = rest.length === 0 ? 'index' : rest.join('/');
    return this.#first([`${dir}/src/exports/${entry}`, `${dir}/src/${entry}`]);
  }

  #first(bases) {
    return bases
      .flatMap((base) => [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`])
      .find((path) => this.#texts.has(path));
  }

  /** The declaration that `name` stands for in the exports or at the top level of a file, followed through re-exports. */
  exported(path, name, seen = new Set()) {
    if (path === undefined || seen.has(`${path}#${name}`)) return undefined;
    seen.add(`${path}#${name}`);
    const file = this.file(path);
    const local = this.topLevel(file).get(name);
    if (local !== undefined) return this.follow(local, seen);
    for (const statement of file.statements) {
      if (!ts.isExportDeclaration(statement) || statement.moduleSpecifier === undefined) continue;
      const target = this.resolve(path, statement.moduleSpecifier.text);
      if (statement.exportClause === undefined) {
        const found = this.exported(target, name, seen);
        if (found !== undefined) return found;
      } else if (ts.isNamedExports(statement.exportClause)) {
        const element = statement.exportClause.elements.find((e) => e.name.text === name);
        if (element !== undefined) {
          return this.exported(target, (element.propertyName ?? element.name).text, seen);
        }
      }
    }
    return undefined;
  }

  /** `declaration` itself, or what it imports. */
  follow(declaration, seen = new Set()) {
    if (!ts.isImportSpecifier(declaration)) return declaration;
    const from = declaration.getSourceFile().fileName;
    const specifier = declaration.parent.parent.parent.moduleSpecifier.text;
    return this.exported(
      this.resolve(from, specifier),
      (declaration.propertyName ?? declaration.name).text,
      seen,
    );
  }

  topLevel(file) {
    let names = this.#tops.get(file);
    if (names === undefined) {
      names = declarationsIn(file.statements);
      this.#tops.set(file, names);
    }
    return names;
  }
}

/** The declarations of a list of statements, by name. */
export function declarationsIn(statements) {
  const names = new Map();
  const bind = (name, declaration) => {
    if (ts.isIdentifier(name)) names.set(name.text, declaration);
    else
      for (const element of name.elements)
        if (!ts.isOmittedExpression(element)) bind(element.name, element);
  };
  for (const statement of statements) {
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations)
        bind(declaration.name, declaration);
    } else if (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) {
      if (
        statement.name !== undefined &&
        (statement.body !== undefined || ts.isClassDeclaration(statement))
      ) {
        names.set(statement.name.text, statement);
      }
    } else if (ts.isImportDeclaration(statement)) {
      const bindings = statement.importClause?.namedBindings;
      if (bindings !== undefined && ts.isNamedImports(bindings)) {
        for (const element of bindings.elements) names.set(element.name.text, element);
      }
    }
  }
  return names;
}

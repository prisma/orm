"""For each check, removes it in a throwaway copy of its package and expects the tests to fail. From the root, after a build: python3 projects/mongo-document-reads/removed-checks/run.py"""
import os, re, shutil, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
ROOT=os.getcwd(); F='packages/2-mongo-family/'
RT=(F+'7-runtime',['test/codecs','test/mongo-runtime.decode.test.ts'])
TG=('packages/3-targets/mongo/1-target',['test/codecs.wire-refusals.test.ts','test/date-time-codecs.test.ts'])
OR=(F+'5-query-builders/orm',['test/collection.unreadable-documents.test.ts','test/compile.test.ts'])
QB=(F+'5-query-builders/query-builder',['test/result-shape.test.ts','test/pipeline-result-shape.test.ts'])
QA=(F+'4-query/query-ast',['test/decode-failures.test.ts','test/result-shape.test.ts'])
SC=('test/integration/test/upgrade-instructions/find-unreadable-documents',['find-unreadable-documents.test.ts','command-line.test.ts'])
SCRIPT='skills/prisma-8/references/scripts/find-unreadable-documents.ts'
E='src/decode-failures.ts'
CT=(F+'1-foundation/mongo-contract',['test/missing-list-means-empty.test.ts'])
D='src/codecs/decoding.ts'; R='src/mongo-runtime.ts'; C='src/core/codecs.ts'; Q='src/result-shape.ts'; M='src/missing-list-means-empty.ts'
def dec(fn): return lambda s: re.sub(r'\b'+fn+r'\(MONGO_\w+, wire\)','wire as never',s)
def rep(a,b): return lambda s: s.replace(a,b,1)
CASES=[
 (RT,'missing or null required value',D,rep('    fail(\n      value === undefined','    if (path !== "") return assign(value);\n    fail(\n      value === undefined')),
 (RT,'null list member',D,rep('      value === undefined && !isListMember\n','      isListMember ? undefined : value === undefined\n')),
 (RT,'not a document',D,rep('if (!isDocument(value)) {','if (!isDocument(value)) {\n          assign(value);\n          return;')),
 (RT,'not a list',D,rep('        if (!Array.isArray(value)) {','        if (!Array.isArray(value)) {\n          assign(value);\n          return;')),
 (RT,'enum member',D,rep('members !== undefined && !isMember(value, members, codec)','members !== undefined && isMember === undefined')),
 (RT,'filled list',D,rep("fieldShape.whenMissing?.kind === 'empty-list'","fieldShape.whenMissing === null")),
 (RT,'other models in the message',D,rep('otherModels.length === 0','otherModels.length >= 0')),
 (RT,'codec refused before the command',R,rep('      assertShapeCodecs(exec.resultShape, this.#codecs, exec.command.collection);','')),
 (RT,'write applied',R,lambda s: re.sub(r'\? failureAfterWrite\(error\)','? error',s)),
 (RT,'only once the driver answered',R,rep('let applied = false;','let applied = true;')),
 (RT,'abort and onRow after a write',R,rep('        applied = true;\n        yield row;','        yield row;\n        applied = true;')),
]+[(TG,fn,C,dec(fn)) for fn in ['stringDecode','booleanDecode','objectIdDecode','doubleDecode','int32Decode','vectorDecode','dateFromWire']]+[
 (TG,'time in the stored form','src/core/date-time-values.ts',rep('if (written === text) return text;','return written;')),
 (OR,'updateAll says applied','src/collection.ts',rep('throw failureAfterWrite(error)','throw error')),
 (OR,'updateAll checks codecs first','src/collection.ts',rep('assertShapeCodecs(resultShape, self.#ctx.context.codecs, self.#collectionName);','')),
 (RT,'advice inside an include',D,rep('{ relation }','{}')),
 (QA,'an error of the application passes through',E,rep(' && PRISMA_ERROR_NAMES.has(error.name)','')),
 (RT,'advice for a deleted document',R,rep("exec.command.kind === 'findOneAndDelete'",'false')),
 (QA,'the original is the cause',E,rep('failure.cause = error;','')),
 (QA,'write in the details',E,rep('...details, ...APPLIED','...details')),
 (TG,'Bson long as Long','src/core/bson-codec-helpers.ts',rep("if (typeof value === 'bigint') return Long.fromBigInt(value);",'')),
 (OR,'deleteAll names deleteAndCount','src/collection.ts',rep('throw decodeFailureBeforeDelete(error)','throw error')),
 (OR,'_id leaves the row','src/collection.ts',rep('rowOf(projectDocument(document, kept))','rowOf(document)')),
 (OR,'_id is kept in the projection','src/selection.ts',rep('[...kept, DOCUMENT_ID]','[...kept]')),
 (QB,'dotted key','src/pipeline-result-shape.ts',rep('if (dot === -1) fields[key] = shape;\n  else','if (dot !== -2) fields[key] = shape;\n  else')),
 (QB,'enum members',Q,rep("...ifDefined('members', enumMembersOf(field, context.contract)),","")),
 (QB,'discriminator exempt',Q,rep('withoutEnum(cf) : cf','cf : cf')),
 (QB,'list filled by shape',Q,rep('context.missingListMeansEmpty && !field.nullable','false')),
 (CT,'validator',M,rep('facts.validator === undefined &&','')),
 (CT,'time series',M,rep('facts.options?.timeseries === undefined &&','')),
 (CT,'managed',M,rep(") === 'managed'",") !== undefined")),
 (SC,'script: a URL without a database',None,rep('if (database === undefined) {','if (database === null) {')),
 (SC,'script: nothing read',None,rep('if (result.read.every(','if (!result.read.every(() => true) && result.read.every(')),
 (SC,'script: values only with --values',None,rep('options.values ?','true ?')),
 (SC,'script: exit code of refused documents',None,rep('? REFUSED : 0','? 0 : 0')),
 (SC,'script: a check that did not finish',None,rep('if (result.findings.length > 0 ||','if (result.findings.length < 0 &&')),
 (SC,'script: grouped by variant',None,rep("kind === undefined ? undefined : own(model.variants, kind);","undefined;")),
 (SC,'script: both halves',None,rep('        await checkField(documents.slice(half), reading);\n','')),
 (SC,'script: missing lists',None,rep("'empty-list' ? [path] : []","'empty-list' ? [] : []")),
 (SC,'script: a check that did not run',None,rep('stop(`The check did not run: ${messageOf(error)}`)','Promise.reject(error)')),
 (SC,'script: stored types apart',None,rep('reason, stored]);','reason]);')),
 (SC,'script: an id that is an object',None,rep('refusal.id ?? idOf(document)',"String(document['_id'])")),
 (SC,'script: relations of an empty database',None,rep('if (relations.length > 0)','if (relations.length < 0)')),
 (SC,'script: findings of the batch that stopped',None,rep('      } finally {\n        options.onProgress?.(result());','        options.onProgress?.(result());\n      } finally {')),
 (CT,'every namespace of the collection',M,rep('entriesOfCollection.every(','entriesOfCollection.some(')),
 (QA,'enum members copied to any depth',Q,rep('shape.members.map(frozenJson)','[...shape.members]')),
 (TG,'a document with a _bsontype key','src/core/bson-scalar-helpers.ts',rep('bsonClassTag(value) === tag',"Reflect.get(value, '_bsontype') === tag")),
 (RT,'details of a runtime error',D,rep('...(isRuntimeError(error) ? error.details : undefined),','')),
 (OR,'an error the caller throws into updateAll','src/collection.ts',rep('for await (const row of changed()) yield row;','yield* changed();')),
 (SC,'script: relation types',None,rep('if (here.some((type) => there.includes(type))) return [];','return [];')),
]
CASES=[(pk,'BASELINE','package.json',None) for pk in (RT,TG,OR,QB,QA,CT,SC)]+CASES
def verdict(mutate,pkg,name,r):
    out=re.sub(r'\x1b\[[0-9;]*m','',r.stdout+r.stderr)
    t=re.search(r'^ +Tests +(.*)$',out,re.M)
    if not mutate: return f"{'baseline ok ' if r.returncode==0 else 'BASELINE RED'} {pkg}: {t[1] if t else ''} {'' if r.returncode==0 else out[-3000:]}"
    ok=r.returncode!=0 and t and 'failed' in t[1]
    return f"{'caught      ' if ok else 'SURVIVED    '} {name}: {t[1] if t else out[-300:]}"
def run_script(i):
  (pkg,tests),name,_,mutate=CASES[i]
  copy=f'{pkg}-mutant-{i}'
  shutil.copytree(f'{ROOT}/{pkg}',f'{ROOT}/{copy}')
  try:
    s=open(f'{ROOT}/{SCRIPT}').read(); m=mutate(s) if mutate else s
    if mutate and m==s: return f'NOT APPLIED  {name}'
    open(f'{ROOT}/{copy}/script.ts','w').write(m)
    for t in tests:
      s=open(f'{ROOT}/{copy}/{t}').read(); assert SCRIPT in s
      open(f'{ROOT}/{copy}/{t}','w').write(s.replace(SCRIPT,f'{copy}/script.ts'))
    where=copy.removeprefix('test/integration/')
    r=subprocess.run(['pnpm','test',*[f'{where}/{t}' for t in tests]],cwd=f'{ROOT}/test/integration',capture_output=True,text=True,env={**os.environ,'PRISMA_SKIP_PRETEST_BUILD':'1'})
    return verdict(mutate,pkg,name,r)
  finally: shutil.rmtree(f'{ROOT}/{copy}')
def run(i):
  (pkg,tests),name,file,mutate=CASES[i]
  if pkg==SC[0]: return run_script(i)
  copy=f'{ROOT}/{pkg}-mutant-{i}'
  shutil.copytree(f'{ROOT}/{pkg}',copy,symlinks=True,ignore=shutil.ignore_patterns('dist','coverage','.tmp*'))
  try:
    p=f'{copy}/{file}'; s=open(p).read(); m=mutate(s) if mutate else s
    if mutate and m==s: return f'NOT APPLIED  {name}'
    open(p,'w').write(m)
    r=subprocess.run(['pnpm','test',*tests],cwd=copy,capture_output=True,text=True)
    return verdict(mutate,pkg,name,r)
  finally: shutil.rmtree(copy)
# Arguments name the checks to run, one at a time and with the unchanged copy of their package first; `script` means every check of the script.
only=sys.argv[1:]
if only:
  chosen=[c for c in CASES if c[1] in only or ('script' in only and c[1].startswith('script:'))]
  CASES=[c for c in CASES if c in chosen or c[1]=='BASELINE' and any(c[0]==k[0] for k in chosen)]
with ThreadPoolExecutor(1 if only else 4) as e:
  for line in e.map(run,range(len(CASES))): print(line,flush=True)

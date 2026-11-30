import json,re,collections
log=open(__import__('sys').argv[1]).read().splitlines()
pkg=None; new=collections.defaultdict(list); fixed=0
recs=collections.defaultdict(list)
for line in log:
    m=re.match(r'^(@prisma/[\w-]+): \d+ exports',line)
    if m: pkg=m.group(1)
    m=re.search(r'to record it: (\{.*\})$',line)
    if m: recs[pkg].append(json.loads(m.group(1)))
for pkg,rs in recs.items():
    path=f"packages/9-public/{pkg}/api-breaks.json"
    data=json.load(open(path))
    idx={(e['path'],e['export'],e['test']):e for e in data}
    for r in rs:
        k=(r['path'],r['export'],r['test'])
        if k in idx: idx[k]['fingerprint']=r['fingerprint']; fixed+=1
        else: new[pkg].append(r)
    open(path,'w').write(json.dumps(data,indent=2,ensure_ascii=False)+'\n')
print('fixed',fixed)
for p,rs in new.items():
    for r in rs: print('NEW',p,r['path'],r['export'],r['test'])

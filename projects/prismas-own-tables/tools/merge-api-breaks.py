import json, subprocess, re, sys
def show(stage, path):
    r = subprocess.run(['git','show',f':{stage}:{path}'],capture_output=True,text=True)
    return json.loads(r.stdout) if r.returncode==0 else []
def key(e): return (e.get('path'),e.get('export'),e.get('test'))
def sentences(t): return [s for s in re.split(r'(?<=[.)])\s+(?=[A-Z`])', t) if s]
for path in sys.argv[1:]:
    base, ours, theirs = show(1,path), show(2,path), show(3,path)
    bk = {key(e):e for e in base}; ok = {key(e):e for e in ours}; tk = {key(e):e for e in theirs}
    out = []; seen=set()
    for e in theirs:
        k=key(e); seen.add(k)
        if k in ok:
            o=ok[k]; m=dict(e)
            extra=[s for s in sentences(o['reason']) if s not in e['reason'] and s not in bk.get(k,{}).get('reason','')]
            if extra: m['reason']=e['reason'].rstrip()+' '+' '.join(extra)
            out.append(m)
        elif k in bk and k not in ok:
            pass  # removed on our side
        else: out.append(e)
    prev=None
    for e in ours:
        k=key(e)
        if k in seen: prev=k; continue
        if k in bk and k not in tk: continue
        idx = next((i+1 for i,x in enumerate(out) if key(x)==prev), 0) if prev else 0
        out.insert(idx,e); seen.add(k); prev=k
    open(path,'w').write(json.dumps(out,indent=2,ensure_ascii=False)+'\n')
    print(path, len(base), len(ours), len(theirs), '->', len(out))

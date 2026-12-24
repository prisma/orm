import re,os,sys
d=sys.argv[1]; n=0; bad={}; rel=0; per=0
for f in sorted(os.listdir(d)):
    s=open(os.path.join(d,f),errors='replace').read()
    s=re.sub(r'(?m)^\s*//.*$','',s)
    if not re.search(r'datasource\s+\w+\s*\{[^}]*provider\s*=\s*"mongodb"',s): continue
    n+=1; models={}
    for name,body in re.findall(r'(?ms)^\s*model\s+(\w+)\s*\{(.*?)^\s*\}',s):
        models[name]={m[1]:(m[2],m[0]) for m in re.finditer(r'(?m)^\s*(\w+)\s+(\w+)\S*[^\n]*',body)}
    hit=0; seen=0
    for name,fields in models.items():
        for fn,(t,line) in fields.items():
            m=re.search(r'fields\s*:\s*\[(\w+)\]\s*,\s*references\s*:\s*\[(\w+)\]',line)
            if t in models and m and m[1] in fields and m[2] in models[t]:
                seen+=1; rel+=1
                a='@db.ObjectId' in fields[m[1]][1]; b='@db.ObjectId' in models[t][m[2]][1]
                if a!=b: hit+=1; bad.setdefault(f,[]).append((name+'.'+m[1],t+'.'+m[2],'key text' if b else 'id text'))
    if hit and hit==seen: per+=1
print('schemas',n,'relations',rel,'schemas with mismatch',len(bad),'where every relation mismatches',per)
for f,b in bad.items(): print(f[:8],len(b),b[:2])

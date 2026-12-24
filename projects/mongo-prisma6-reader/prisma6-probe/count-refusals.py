import re,os,sys,collections
d=sys.argv[1]; C=collections.Counter(); only=collections.Counter(); n=0; sizes=[]; lit=collections.Counter(); blocked=[]
for f in sorted(os.listdir(d)):
    s=open(os.path.join(d,f),errors='replace').read()
    s=re.sub(r'(?m)(?<!:)//(?![^"\n]*"\s*$).*$','',s)
    if not re.search(r'datasource\s+\w+\s*\{[^}]*provider\s*=\s*"mongodb"',s): continue
    n+=1
    blocks=re.findall(r'(?m)^\s*(model|type)\s+(\w+)\s*\{(.*?)^\s*\}',s,re.S)
    models={b[1] for b in blocks if b[0]=='model'}; types={b[1] for b in blocks if b[0]=='type'}
    sizes.append(len(models)); k=set()
    for kind,name,body in blocks:
        for l in body.split('\n'):
            l=l.strip()
            m=re.match(r'(\w+)\s+(\w+)(\[\])?(\?)?',l)
            if l.startswith('@@'):
                if re.search(r'\[[^\]]*\w\.\w',l): k.add('nested index')
                if l.startswith('@@id'): k.add('other')
                continue
            if not m: continue
            fn,t,li,op=m.groups()
            for dm in re.findall(r'@default\((.*)',l):
                if re.match(r'auto\(\)',dm): pass
                elif re.match(r'now\(\)',dm):
                    if op: k.add('now/updatedAt on optional')
                    if kind=='type': k.add('default in composite')
                elif re.match(r'(uuid|cuid|ulid|nanoid)\(',dm): k.add('id generator default')
                else:
                    k.add('literal default'); lit[re.match(r'(true|false|"[^"]*"|-?[\d.]+|\[|\w+)?',dm).group(0) if re.match(r'(true|false|\d)',dm) else ('list' if dm.startswith('[') else 'string' if dm.startswith('"') else 'enum/other')]+=1
                    if kind=='type': k.add('default in composite')
            if '@updatedAt' in l and op: k.add('now/updatedAt on optional')
            if re.search(r'@id\b',l) and '@db.ObjectId' not in l: k.add('non-ObjectId id')
            if t in models:
                if re.search(r'on(Delete|Update)\s*:',l): k.add('self-relation (NoAction)' if t==name else 'referential action')
                if li and 'fields' in l: k.add('id-list many-to-many')
            if kind=='type' and '@map' in l: k.add('@map in composite')
            if 'Unsupported(' in l: k.add('Unsupported')
            if '@db.Timestamp' in l: k.add('@db.Timestamp')
    for x in k: C[x]+=1
    done={'non-ObjectId id','now/updatedAt on optional','id-list many-to-many','id generator default','nested index','Unsupported'}
    blocked.append((bool(k),bool(k-done),bool(k-done-{'literal default'}),bool(k-{'literal default'})))
print('schemas',n,'median models',sorted(sizes)[n//2], '10+ models',sum(z>=10 for z in sizes))
for x,c in C.most_common(): print(f'{c:4} {100*c//n:3}% {x}')
print('refused today',sum(b[0] for b in blocked)); print('refused after this project',sum(b[1] for b in blocked)); print('refused after, if literals were also filled',sum(b[2] for b in blocked)); 
big=[b for b,z in zip(blocked,sizes) if z>=10]; print('10+ models: today',sum(b[0] for b in big),'after',sum(b[1] for b in big),'after+literals',sum(b[2] for b in big)); print(lit.most_common(8))

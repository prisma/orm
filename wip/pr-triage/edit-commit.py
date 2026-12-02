# usage: edit-commit.py <head-sha> <path> <old> <new> [<old> <new> ...]; prints the new blob after replacing each old exactly once
import subprocess,sys
head,path=sys.argv[1],sys.argv[2]
s=subprocess.run(['git','show',f'{head}:{path}'],capture_output=True,text=True,check=True).stdout
pairs=sys.argv[3:]
for i in range(0,len(pairs),2):
    old,new=pairs[i],pairs[i+1]
    n=s.count(old)
    if n!=1: sys.exit(f'expected 1 match, found {n}: {old!r}')
    s=s.replace(old,new)
sys.stdout.write(s)

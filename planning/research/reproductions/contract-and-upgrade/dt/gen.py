import re,sys
p=sys.argv[1]+'/migration.ts';s=open(p).read()
s=s.replace("'@prisma/orm-mongo/migration'","'/home/dev/orca/workspaces/orm/missing-migration-error/packages/9-public/@prisma/orm-mongo/dist/migration.mjs'")
s=s.replace("collMod }","collMod, dataTransform, rawUpdateMany, rawAggregate }")
s=s.replace("\nclass M","import { ObjectId } from '/home/dev/orca/workspaces/orm/missing-migration-error/packages/9-public/@prisma/orm-mongo/dist/bson.mjs';\nclass M")
s=s.replace("return [","return [dataTransform('fix-at', { run: () => rawUpdateMany('A', { _id: new ObjectId('64b000000000000000000001') }, { $set: { extra: 'moved' } }) }), dataTransform('fix-date', { run: () => rawUpdateMany('A', { email: 'y' }, { $set: { extra: 'x', at: new Date('2020-01-01T00:00:00Z') } }) }),",1)
# transforms after collMod so validator permits: reorder
open(p,'w').write(s)

"""Counts the types of the ids in a folder of Prisma 6 MongoDB schemas, one schema per file: python3 count-id-types.py <folder>"""
import collections
import pathlib
import re
import sys

types = collections.Counter()
schemas = 0
for path in sorted(pathlib.Path(sys.argv[1]).iterdir()):
    text = re.sub(r"(?m)^\s*//.*$", "", path.read_text(errors="replace"))
    if not re.search(r'datasource\s+\w+\s*\{[^}]*provider\s*=\s*"mongodb"', text):
        continue
    schemas += 1
    for body in re.findall(r"^model\s+\w+\s*\{(.*?)^\}", text, re.S | re.M):
        block_id = re.search(r"^\s*@@id\(\[?\s*(\w+)\s*\]?\)", body, re.M)
        for name, type_name, rest in re.findall(r"^[ \t]*(\w+)[ \t]+(\w+)([^\n]*)", body, re.M):
            is_block_id = block_id is not None and block_id.group(1) == name
            if re.search(r"@id\b", rest.split("//")[0]) or is_block_id:
                types[type_name + (" @db.ObjectId" if "@db.ObjectId" in rest else "")] += 1
print(f"{schemas} schemas, {sum(types.values())} ids: {dict(types.most_common())}")

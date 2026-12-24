cd "$(dirname "$0")"
~/.cache/mongodb-binaries/mongod-x64-nixos-8.2.6 --dbpath $PWD/db --port 27977 --replSet rs --bind_ip 127.0.0.1 > mongod.log 2>&1 &
MP=$!; sleep 4; timeout 100 node "$1"; echo exit $?; kill $MP; wait $MP 2>/dev/null

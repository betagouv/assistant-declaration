#!/bin/sh

# Signal that migration is in progress
echo "1" > /tmp/.migrating
echo "Apply pending Prisma migrations..."
node ./dist/scripts/migrate-deploy.cjs || { echo "ERROR: Prisma migrations failed"; rm -f /tmp/.migrating; exit 1; }

echo "Check pg-boss schema..."
node ./dist/scripts/check-pgboss-schema.cjs || { echo "ERROR: pg-boss schema check failed"; rm -f /tmp/.migrating; exit 1; }

# Migration complete - remove signal
rm -f /tmp/.migrating

echo "Start the server"
node ./dist/server.js &
next_pid=$!

stop_server() {
  echo "Shut down Next.js server..."
  kill $next_pid
  exit 0
}
trap stop_server INT

# Wait for server readiness then init services
timeout=10
counter=0
host="$HOSTNAME:$PORT"

while true; do
  response=$(curl --write-out %{http_code} --silent --output /dev/null "http://$host" 2>/dev/null)
  if [ "$response" = "200" ] || [ "$response" = "301" ] || [ "$response" = "302" ] || [ "$response" = "307" ]; then
    break
  fi
  if [ $counter -eq $timeout ]; then
    echo "Error: server not ready"
    kill $next_pid
    exit 1
  fi
  sleep 1
  counter=$((counter+1))
done

curl http://$host/api/init
echo "Services initialized"

wait $next_pid

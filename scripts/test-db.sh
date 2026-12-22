#!/usr/bin/env bash
# Assicura che ci sia un Postgres per i test su localhost:5432 (utente e password: postgres).
# Non fa nulla se la porta risponde già o se PANDACOUNT_TEST_CONNECTION indica un altro server.
set -euo pipefail

[ -n "${PANDACOUNT_TEST_CONNECTION:-}" ] && exit 0

listening() { (exec 3<>/dev/tcp/127.0.0.1/5432) 2>/dev/null; }
listening && exit 0

name=pandacount-test-db
if docker info >/dev/null 2>&1; then
  # Senza fsync: i dati dei test sono usa e getta e i test creano un database per caso.
  docker start "$name" >/dev/null 2>&1 ||
    docker run -d --name "$name" -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:5432:5432 \
      postgres:16-alpine -c fsync=off -c synchronous_commit=off -c full_page_writes=off >/dev/null
  for _ in $(seq 1 60); do
    # -h: durante l'inizializzazione il server temporaneo ascolta solo sul socket.
    docker exec "$name" pg_isready -q -h 127.0.0.1 -U postgres && exit 0
    sleep 0.5
  done
elif [ "${CLAUDE_CODE_REMOTE:-}" = true ] && command -v pg_ctlcluster >/dev/null; then
  # Sessioni cloud di Claude Code: niente Docker, ma c'è un Postgres 16 installato e usa e getta.
  # Solo qui se ne cambiano password e impostazioni: su un altro computer potrebbe contenere dati veri.
  pg_ctlcluster 16 main start
  for _ in $(seq 1 60); do pg_isready -q -h 127.0.0.1 && break; sleep 0.5; done
  su postgres -c "psql -q -v ON_ERROR_STOP=1 -c \"ALTER USER postgres PASSWORD 'postgres'\" \
    -c 'ALTER SYSTEM SET fsync=off' -c 'ALTER SYSTEM SET synchronous_commit=off' \
    -c 'ALTER SYSTEM SET full_page_writes=off' -c 'SELECT pg_reload_conf()'" >/dev/null
  exit 0
fi

echo "Nessun Postgres su localhost:5432: avvia Docker oppure imposta PANDACOUNT_TEST_CONNECTION." >&2
exit 1

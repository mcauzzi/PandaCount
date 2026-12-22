#!/usr/bin/env bash
# Gli stessi controlli della CI (.github/workflows/ci.yml), con un riepilogo breve: l'output completo
# di un passo si vede solo se fallisce.
set -uo pipefail

usage() {
  cat <<'USAGE'
Uso: scripts/check.sh [backend|web|e2e|all] [argomenti]

  (niente)                  backend e web in parallelo
  backend [argomenti]       restore, stile, build, test; gli argomenti vanno a `dotnet test`
                            es. scripts/check.sh backend --filter EntryTests
  web                       audit, client API, catalogo i18n, lint, test, build
  e2e [argomenti]           build di web e API, poi Playwright; gli argomenti vanno a `playwright test`
                            es. scripts/check.sh e2e main.e2e.ts --project chromium
  all                       backend e web, poi e2e
USAGE
}

root=$(cd "$(dirname "$0")/.." && pwd)
cd "$root" || exit 1
export DOTNET_CLI_TELEMETRY_OPTOUT=1 DOTNET_NOLOGO=1 NG_CLI_ANALYTICS=false
logs=$(mktemp -d)
api_pid=
cleanup() {
  [ -n "$api_pid" ] && kill "$api_pid" 2>/dev/null
  rm -rf "$logs"
}
trap cleanup EXIT

# step <nome> <comando...>: esegue, misura e stampa l'output solo in caso di errore.
step() {
  local name=$1 start=$SECONDS log
  shift
  log="$logs/${name//[^a-zA-Z0-9]/_}.log"
  if "$@" >"$log" 2>&1; then
    echo "ok      $name ($((SECONDS - start))s)"
  else
    { echo "ERRORE  $name ($((SECONDS - start))s): $*"; tail -n 80 "$log" | sed 's/^/        /'; } >&2
    return 1
  fi
}

# in_web <comando...>: esegue nella cartella web/.
in_web() { (cd web && "$@"); }

# Aspetta tutti i processi indicati; fallisce se ne fallisce uno.
wait_all() {
  local failed=0 pid
  for pid in "$@"; do wait "$pid" || failed=1; done
  return $failed
}

web_deps() {
  # npm scrive node_modules/.package-lock.json alla fine dell'installazione: più vecchio del lock = da rifare.
  [ web/node_modules/.package-lock.json -nt web/package-lock.json ] ||
    step "web: npm ci" in_web npm ci --no-fund
}

backend_build() {
  step "backend: restore" dotnet restore --locked-mode &&
    step "backend: build" dotnet build --configuration Release --no-restore
}

backend() {
  step "backend: Postgres" scripts/test-db.sh || return 1
  backend_build || return 1
  step "backend: stile (dotnet format)" dotnet format --no-restore --verify-no-changes &
  local format=$!
  step "backend: test" dotnet test --configuration Release --no-build "$@" &
  wait_all "$format" $!
}

web() {
  web_deps || return 1
  local pids=()
  step "web: audit" in_web npm audit --audit-level=high & pids+=($!)
  step "web: client API (check:api)" in_web npm run check:api & pids+=($!)
  step "web: lint" in_web npm run lint & pids+=($!)
  step "web: test" in_web npm run test:ci & pids+=($!)
  # In fila: tutti e due compilano l'app.
  { step "web: testi (check:i18n)" in_web npm run check:i18n; a=$?; step "web: build" in_web npm run build && [ $a -eq 0 ]; } &
  pids+=($!)
  wait_all "${pids[@]}"
}

e2e() {
  step "e2e: Postgres" scripts/test-db.sh || return 1
  if [ "${built:-}" != 1 ]; then
    web_deps || return 1
    backend_build & local b=$!
    step "web: build" in_web npm run build &
    wait_all "$b" $! || return 1
  fi

  local port=${E2E_PORT:-18080} pg=${PANDACOUNT_TEST_CONNECTION:-"Host=localhost;Port=5432;Username=postgres;Password=postgres"}
  local token api_log="$logs/api.log"
  token=$(node -p 'require("crypto").randomBytes(32).toString("hex")')
  if (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null; then
    echo "ERRORE  e2e: la porta $port è occupata (cambiala con E2E_PORT)" >&2
    return 1
  fi
  # Stesse impostazioni del job e2e della CI.
  (
    cd src/PandaCount.Api/bin/Release/net10.0 &&
      ASPNETCORE_ENVIRONMENT=Production ASPNETCORE_URLS="http://127.0.0.1:$port" \
        ASPNETCORE_WEBROOT="$root/web/dist/pandacount/browser" Admin__Token="$token" \
        Access__FailedAttemptsPerMinute=1000 ExchangeRates__Enabled=false TZ=Europe/Rome \
        ConnectionStrings__PandaCount="$pg;Database=pandacount_e2e" \
        exec dotnet PandaCount.Api.dll
  ) >"$api_log" 2>&1 &
  api_pid=$!
  local i ready=
  for i in $(seq 1 60); do
    curl -fsS "http://127.0.0.1:$port/healthz" >/dev/null 2>&1 && ready=1 && break
    kill -0 "$api_pid" 2>/dev/null || break
    sleep 1
  done
  if [ -z "$ready" ]; then
    { echo "ERRORE  e2e: l'API non parte"; tail -n 40 "$api_log"; } >&2
    return 1
  fi
  E2E_BASE_URL="http://127.0.0.1:$port" E2E_ADMIN_TOKEN="$token" \
    step "e2e: Playwright" in_web npx playwright test --trace off "$@"
}

target=${1:-default}
[ $# -gt 0 ] && shift
case $target in
  backend) backend "$@" ;;
  web) web ;;
  e2e) e2e "$@" ;;
  default | all)
    backend & b=$!
    web & wait_all "$b" $!
    status=$?
    if [ "$target" = all ] && [ $status -eq 0 ]; then built=1 e2e; status=$?; fi
    (exit $status)
    ;;
  -h | --help | help) usage; exit 0 ;;
  *) usage >&2; exit 2 ;;
esac
status=$?
[ $status -eq 0 ] && echo "Tutto a posto." || echo "Ci sono errori." >&2
exit $status

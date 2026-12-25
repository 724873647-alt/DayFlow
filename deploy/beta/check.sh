#!/usr/bin/env bash
# Run only against the disposable PostgreSQL service of the hosted verify job.
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "${RUNNER_ENVIRONMENT:-}" == github-hosted ]]
[[ "$DAYFLOW_TEST_DATABASE_URL" == "postgresql://dayflow_test:dayflow_test@localhost:5432/dayflow_v2_test_ci" ]]
docker build -f deploy/beta/Dockerfile --tag dayflow-check .
check_region() (
  export DAYFLOW_CLOUD_HOST="$1.example.org" DAYFLOW_CLOUD_REGION="$1"
  export DAYFLOW_CLOUD_DATABASE_URL="postgresql://dayflow_test:dayflow_test@127.0.0.1:5432/dayflow_cloud_$1"
  export DAYFLOW_CLOUD_ORIGIN="https://$DAYFLOW_CLOUD_HOST"
  docker compose -f deploy/beta/compose.yaml config --quiet
  psql "$DAYFLOW_TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -c "CREATE DATABASE dayflow_cloud_$1"
  trap 'docker rm -f dayflow-container-check >/dev/null 2>&1 || true; psql "$DAYFLOW_TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -c "DROP DATABASE dayflow_cloud_$DAYFLOW_CLOUD_REGION WITH (FORCE)"' EXIT
  docker run --name dayflow-container-check --read-only --network host --detach \
    -e DAYFLOW_CLOUD_REGION -e DAYFLOW_CLOUD_DATABASE_URL -e DAYFLOW_CLOUD_ORIGIN dayflow-check
  request=(curl --max-time 4 --silent --fail -H "Host: $DAYFLOW_CLOUD_HOST" -H 'X-Forwarded-Proto: https')
  for _ in {1..20}; do
    if "${request[@]}" http://127.0.0.1:3001/healthz | grep -Fxq ok; then
      "${request[@]}" http://127.0.0.1:3001/api/auth/session | grep -Fq "\"region\":\"$1\""
      "${request[@]}" http://127.0.0.1:3001/ | grep -Fq 'DayFlow'
      status=$(curl --max-time 4 --silent --output /dev/null --write-out '%{http_code}' \
        -H "Host: $2.example.org" -H 'X-Forwarded-Proto: https' http://127.0.0.1:3001/api/auth/session)
      [[ "$status" == 403 ]]
      echo "Passed: $1 read-only container, session, UI and foreign region rejection"
      exit 0
    fi
    sleep 1
  done
  docker logs dayflow-container-check
  exit 1
)
check_region cn global
check_region global cn

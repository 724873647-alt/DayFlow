#!/usr/bin/env bash
# Run only against the disposable PostgreSQL service of the hosted verify job.
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "${RUNNER_ENVIRONMENT:-}" == github-hosted ]]
[[ "$DAYFLOW_TEST_DATABASE_URL" == "postgresql://dayflow_test:dayflow_test@localhost:5432/dayflow_v2_test_ci" ]]
export DAYFLOW_CLOUD_HOST=beta.example.org DAYFLOW_CLOUD_REGION=global
export DAYFLOW_CLOUD_DATABASE_URL=postgresql://dayflow_test:dayflow_test@127.0.0.1:5432/dayflow_cloud_global
export DAYFLOW_CLOUD_ORIGIN=https://beta.example.org
docker compose -f deploy/beta/compose.yaml config --quiet
docker build -f deploy/beta/Dockerfile --tag dayflow-check .
psql "$DAYFLOW_TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -c 'CREATE DATABASE dayflow_cloud_global'
trap 'docker rm -f dayflow-container-check >/dev/null 2>&1 || true; psql "$DAYFLOW_TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -c "DROP DATABASE dayflow_cloud_global WITH (FORCE)"' EXIT
docker run --name dayflow-container-check --read-only --network host --detach \
  -e DAYFLOW_CLOUD_REGION -e DAYFLOW_CLOUD_DATABASE_URL -e DAYFLOW_CLOUD_ORIGIN dayflow-check
request=(curl --max-time 4 --silent --fail -H "Host: $DAYFLOW_CLOUD_HOST" -H 'X-Forwarded-Proto: https')
for _ in {1..20}; do
  if "${request[@]}" http://127.0.0.1:3001/healthz | grep -Fxq ok; then
    "${request[@]}" http://127.0.0.1:3001/api/auth/session | grep -Fq '"region":"global"'
    "${request[@]}" http://127.0.0.1:3001/ | grep -Fq 'DayFlow'
    echo 'Passed: independent read-only regional container, session and UI'
    exit 0
  fi
  sleep 1
done
docker logs dayflow-container-check
exit 1

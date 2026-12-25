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
  trap 'docker rm -f dayflow-container-check >/dev/null 2>&1 || true; psql "$DAYFLOW_TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -c "DROP DATABASE dayflow_cloud_$DAYFLOW_CLOUD_REGION"' EXIT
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

# Simulate Render's assigned origin and non-default port in the disposable database
# container namespace. Check the process through loopback only. No Render API calls.
: "${DAYFLOW_TEST_PG_CONTAINER:?}"
psql "$DAYFLOW_TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -c 'CREATE DATABASE dayflow_cloud_global'
trap 'docker rm -f dayflow-render-check >/dev/null 2>&1 || true; psql "$DAYFLOW_TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -c "DROP DATABASE dayflow_cloud_global"' EXIT
docker run --name dayflow-render-check --read-only --network "container:$DAYFLOW_TEST_PG_CONTAINER" --detach \
  -e RENDER=true -e PORT=10110 -e RENDER_EXTERNAL_URL=https://dayflow-test.onrender.com \
  -e DAYFLOW_CLOUD_REGION=global \
  -e DAYFLOW_CLOUD_DATABASE_URL=postgresql://dayflow_test:dayflow_test@127.0.0.1:5432/dayflow_cloud_global dayflow-check
docker exec -i dayflow-render-check node --input-type=module <<'JS'
import assert from 'node:assert/strict';
import { get } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
const read=(path,headers={})=>new Promise((resolve,reject)=>{
  get({host:'127.0.0.1',port:10110,path,headers:{host:'dayflow-test.onrender.com',...headers}},res=>{
    let text='';
    res.on('data',chunk=>{text+=chunk});
    res.on('end',()=>resolve({status:res.statusCode,text}));
  }).on('error',reject);
});
for(let i=0;i<20;i++){
  const live=await read('/healthz').catch(()=>null);
  if(live?.status===200)break;
  await sleep(1000);
}
assert.equal((await read('/healthz')).status,200);
assert.equal((await read('/api/auth/session')).status,403);
const session=await read('/api/auth/session',{'x-forwarded-proto':'https'});
assert.equal(session.status,200);
assert.deepEqual(JSON.parse(session.text),{authenticated:false,mode:'cloud',region:'global'});
console.log('Passed: simulated Render container, assigned origin and port, health and HTTPS requirements');
JS

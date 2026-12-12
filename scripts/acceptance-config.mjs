export function acceptanceUrl(env) {
  const dedicated = env.DAYFLOW_ACCEPTANCE_DATABASE_URL;
  const url = URL.parse(dedicated || env.DATABASE_URL);
  const target = '/dayflow_v2_acceptance';
  if (!url || !['postgres:', 'postgresql:'].includes(url.protocol) ||
      !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      (dedicated && url.pathname !== target) || url.search || url.hash) {
    throw Error('需要本机 PostgreSQL 连接，专用地址必须指向 dayflow_v2_acceptance，禁止附加参数。');
  }
  url.pathname = target;
  return url.href;
}

export function usbForward(adb, endpoint) {
  let serial;
  let owned = false;
  function reverse(...args) {
    return adb('-s', serial, 'reverse', ...args);
  }
  function connected() {
    return owned && reverse('--list').split(/\r?\n/).some(line =>
      line.trim().split(/\s+/).slice(-2).join(' ') === endpoint + ' ' + endpoint);
  }
  return {
    connect() {
      if (adb('-d', 'get-state') !== 'device') throw Error('USB unauthorized');
      serial = adb('-d', 'get-serialno');
      if (!serial || serial === 'unknown') throw Error('USB unavailable');
      reverse('--no-rebind', endpoint, endpoint);
      owned = true;
      if (!connected()) throw Error('USB mapping unavailable');
    },
    connected,
    close() {
      if (connected()) reverse('--remove', endpoint);
      owned = false;
    }
  };
}

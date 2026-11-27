const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const { createPlotmasterServer } = require('../server');

const projectRoot = path.resolve(__dirname, '..');

function waitFor(predicate, timeoutMs = 2000, label = 'condition') {
  return new Promise((resolve, reject) => {
    const startedAt = Date.now();
    const timer = setInterval(() => {
      let result = false;
      try {
        result = predicate();
      } catch (err) {
        clearInterval(timer);
        reject(err);
        return;
      }
      if (result) {
        clearInterval(timer);
        resolve();
        return;
      }
      if (Date.now() - startedAt > timeoutMs) {
        clearInterval(timer);
        reject(new Error(`Timed out waiting for ${label}`));
      }
    }, 20);
  });
}

function openSse(baseUrl) {
  return new Promise((resolve, reject) => {
    const req = http.get(`${baseUrl}/__plotmaster_events`, res => {
      if (res.statusCode !== 200) {
        reject(new Error(`SSE returned ${res.statusCode}`));
        return;
      }
      assert.match(String(res.headers['content-type']), /text\/event-stream/);
      let body = '';
      const onData = chunk => {
        body += chunk.toString('utf8');
        if (body.includes(': connected')) {
          res.off('data', onData);
          resolve({ req, res, body });
        }
      };
      res.on('data', onData);
      res.on('error', reject);
    });
    req.on('error', reject);
  });
}

(async () => {
  const instance = createPlotmasterServer({
    startupGraceMs: 60_000,
    idleExitMs: 60_000,
    onExit: () => {
      throw new Error('Server exited while the test window was open');
    },
  });

  const address = await instance.start(0, '127.0.0.1');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    let response = await fetch(`${baseUrl}/__plotmaster_health`);
    assert.equal(response.status, 200);
    assert.equal(await response.text(), 'plotmaster-ok');

    response = await fetch(`${baseUrl}/`);
    assert.equal(response.status, 200);
    assert.match(String(response.headers.get('content-type')), /text\/html/);
    assert.match(await response.text(), /Plotmaster/);

    for (const route of ['/app.js', '/style.css', '/libs/xlsx.full.min.js', '/logo.ico']) {
      response = await fetch(`${baseUrl}${route}`);
      assert.equal(response.status, 200, `Expected ${route} to be served`);
      assert.ok((await response.arrayBuffer()).byteLength > 0, `Expected ${route} to be non-empty`);
    }

    for (const route of ['/missing.txt', '/PRD.TXT', '/libs/', '/libs/..%2fserver.js', '/libs/%2e%2e%2fserver.js']) {
      response = await fetch(`${baseUrl}${route}`);
      assert.equal(response.status, 404, `Expected ${route} to be hidden`);
    }

    response = await fetch(`${baseUrl}/`, { method: 'POST' });
    assert.equal(response.status, 405);
    assert.equal(response.headers.get('allow'), 'GET, HEAD');

    response = await fetch(`${baseUrl}/`, { method: 'HEAD' });
    assert.equal(response.status, 200);
    assert.equal(await response.text(), '');

    const sse = await openSse(baseUrl);
    assert.equal(instance.activeClients, 1);
    sse.req.destroy();
    await waitFor(() => instance.activeClients === 0, 2000, 'SSE disconnect');
  } finally {
    await instance.stop();
  }

  // The startup grace timer exits a server that nobody ever connected to.
  let graceExited = false;
  const graceInstance = createPlotmasterServer({
    startupGraceMs: 40,
    idleExitMs: 60_000,
    onExit: () => { graceExited = true; },
  });
  await graceInstance.start(0, '127.0.0.1');
  try {
    await waitFor(() => graceExited, 2000, 'startup grace exit');
  } finally {
    await graceInstance.stop();
  }

  // After the last window disconnects, the idle timer exits the server.
  let idleExited = false;
  const idleInstance = createPlotmasterServer({
    startupGraceMs: 60_000,
    idleExitMs: 40,
    onExit: () => { idleExited = true; },
  });
  const idleAddress = await idleInstance.start(0, '127.0.0.1');
  try {
    const idleSse = await openSse(`http://127.0.0.1:${idleAddress.port}`);
    assert.equal(idleInstance.activeClients, 1);
    idleSse.req.destroy();
    await waitFor(() => idleInstance.activeClients === 0, 2000, 'idle SSE disconnect');
    await waitFor(() => idleExited, 2000, 'idle exit');
  } finally {
    await idleInstance.stop();
  }

  // Launcher and app contracts.
  const vbsSource = fs.readFileSync(path.join(projectRoot, 'Plotmaster.vbs'), 'utf8');
  assert.match(vbsSource, /http:\/\/127\.0\.0\.1:51888\//);
  assert.match(vbsSource, /server\.js/);
  assert.match(vbsSource, /--app=/);
  assert.doesNotMatch(vbsSource, /file:\/\/\//);

  const appSource = fs.readFileSync(path.join(projectRoot, 'app.js'), 'utf8');
  assert.match(appSource, /setupLocalServerHeartbeat\(\)/);
  assert.match(appSource, /LOCAL_SERVER_EVENTS_PATH = '\/__plotmaster_events'/);
  assert.match(appSource, /Allow on every visit/);
  assert.match(appSource, /每次访问时允许/);

  console.log('Local server and launcher tests passed.');
})().catch(err => {
  console.error(err);
  process.exit(1);
});

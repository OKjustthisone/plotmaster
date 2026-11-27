'use strict';

// Minimal local static server for Plotmaster.
//
// Why this exists: Chromium does not persist File System Access permissions for
// file:// pages. Serving the app from a stable http://127.0.0.1:<port> origin
// lets the user choose "Allow on every visit" once and keep folder access
// across browser restarts. The server only listens on loopback and serves a
// small whitelist of app assets.
//
// The server exits on its own when no Plotmaster window is connected. The page
// keeps an EventSource connection open; after the last window closes, the
// process waits for a grace period and then stops.

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const HOST = '127.0.0.1';
const DEFAULT_PORT = 51888;
const DEFAULT_IDLE_EXIT_MS = 5 * 60 * 1000;
const DEFAULT_STARTUP_GRACE_MS = 10 * 60 * 1000;
const ROOT = __dirname;

const STATIC_FILES = new Set(['index.html', 'app.js', 'style.css', 'logo.png', 'logo.ico']);
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
};

function readDuration(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function sendText(res, status, text, method = 'GET') {
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(method === 'HEAD' ? undefined : text);
}

function notFound(res, method = 'GET') {
  sendText(res, 404, 'Not found', method);
}

function createPlotmasterServer(options = {}) {
  const root = options.root ? path.resolve(options.root) : ROOT;
  const idleExitMs = Number.isFinite(options.idleExitMs)
    ? options.idleExitMs
    : DEFAULT_IDLE_EXIT_MS;
  const startupGraceMs = Number.isFinite(options.startupGraceMs)
    ? options.startupGraceMs
    : DEFAULT_STARTUP_GRACE_MS;
  const onExit = typeof options.onExit === 'function'
    ? options.onExit
    : () => process.exit(0);

  let activeClients = 0;
  let exitTimer = null;
  let started = false;
  const sockets = new Set();

  function clearExitTimer() {
    if (exitTimer) {
      clearTimeout(exitTimer);
      exitTimer = null;
    }
  }

  function scheduleExit(delay) {
    clearExitTimer();
    if (!Number.isFinite(delay) || delay < 0) return;
    exitTimer = setTimeout(() => {
      exitTimer = null;
      if (activeClients === 0) onExit();
    }, delay);
  }

  const server = http.createServer((req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, {
        Allow: 'GET, HEAD',
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end('Method not allowed');
      return;
    }

    let pathname;
    try {
      pathname = decodeURIComponent(new URL(req.url, `http://${HOST}`).pathname);
    } catch (err) {
      sendText(res, 400, 'Bad request', req.method);
      return;
    }

    if (pathname === '/__plotmaster_health') {
      sendText(res, 200, 'plotmaster-ok', req.method);
      return;
    }

    if (pathname === '/__plotmaster_events') {
      if (req.method === 'HEAD') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-store',
        });
        res.end();
        return;
      }

      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.write(': connected\n\n');

      activeClients += 1;
      clearExitTimer();

      let closed = false;
      const heartbeat = setInterval(() => {
        if (!closed) res.write(': ping\n\n');
      }, 20 * 1000);

      const cleanup = () => {
        if (closed) return;
        closed = true;
        clearInterval(heartbeat);
        activeClients = Math.max(0, activeClients - 1);
        if (activeClients === 0) scheduleExit(idleExitMs);
      };

      req.on('close', cleanup);
      res.on('close', cleanup);
      return;
    }

    const relativePath = pathname === '/' ? 'index.html' : pathname.slice(1);
    let filePath;

    if (relativePath.startsWith('libs/')) {
      const libraryName = relativePath.slice('libs/'.length);
      // Reject empty names, nested paths, and hidden/dot files.
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(libraryName)) {
        notFound(res, req.method);
        return;
      }
      filePath = path.join(root, 'libs', libraryName);
    } else {
      if (!STATIC_FILES.has(relativePath)) {
        notFound(res, req.method);
        return;
      }
      filePath = path.join(root, relativePath);
    }

    fs.stat(filePath, (err, stats) => {
      if (err || !stats.isFile()) {
        notFound(res, req.method);
        return;
      }

      const extension = path.extname(filePath).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[extension] || 'application/octet-stream',
        'Content-Length': stats.size,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });

      if (req.method === 'HEAD') {
        res.end();
        return;
      }

      const stream = fs.createReadStream(filePath);
      stream.on('error', () => res.destroy());
      stream.pipe(res);
    });
  });

  server.on('connection', socket => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });

  function start(port = DEFAULT_PORT, host = HOST) {
    if (started) return Promise.resolve(server.address());
    return new Promise((resolve, reject) => {
      const onError = err => {
        server.removeListener('listening', onListening);
        reject(err);
      };
      const onListening = () => {
        server.removeListener('error', onError);
        started = true;
        const address = server.address();
        scheduleExit(startupGraceMs);
        resolve(address);
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(port, host);
    });
  }

  function stop() {
    clearExitTimer();
    return new Promise(resolve => {
      if (!started) {
        resolve();
        return;
      }
      started = false;
      for (const socket of sockets) socket.destroy();
      sockets.clear();
      server.close(() => resolve());
    });
  }

  return {
    server,
    start,
    stop,
    get activeClients() {
      return activeClients;
    },
  };
}

if (require.main === module) {
  const port = readDuration(process.env.PLOTMASTER_PORT, DEFAULT_PORT);
  const idleExitMs = readDuration(process.env.PLOTMASTER_IDLE_MS, DEFAULT_IDLE_EXIT_MS);
  const startupGraceMs = readDuration(process.env.PLOTMASTER_STARTUP_GRACE_MS, DEFAULT_STARTUP_GRACE_MS);
  const instance = createPlotmasterServer({ idleExitMs, startupGraceMs });

  instance.start(port, HOST)
    .then(address => {
      console.log(`[plotmaster] http://${HOST}:${address.port}/`);
    })
    .catch(err => {
      console.error(`[plotmaster] server error: ${err.message}`);
      process.exit(1);
    });

  process.on('SIGINT', () => process.exit(0));
  process.on('SIGTERM', () => process.exit(0));
}

module.exports = {
  createPlotmasterServer,
  DEFAULT_PORT,
  DEFAULT_IDLE_EXIT_MS,
  DEFAULT_STARTUP_GRACE_MS,
};

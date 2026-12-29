/**
 * Mini DSH host for end-to-end tests: real HTTP server carrying the plugin's
 * control route, plus the real standalone dsh-desk-kid plugin loaded via apply().
 * No dsh-pet mock exists: the plugin owns its minimal pet store.
 */
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { apply } from '../../index.js';

const config = JSON.parse(process.env.ROAM_TEST_CONFIG_JSON || '{}');
const stateFile = join(process.env.DSH_HOME, 'dsh-desk-kid', 'state.json');
// A fresh install has no kid until it is adopted; tests opt out with DSH_DESK_KID_ADOPT=0.
if (process.env.DSH_DESK_KID_ADOPT !== '0') {
  mkdirSync(dirname(stateFile), { recursive: true });
  if (!existsSync(stateFile)) writeFileSync(stateFile, JSON.stringify({ adopted: true }));
}

const pluginRoutes = [];
const disposers = [];
const logLines = [];

function send(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(body) });
  res.end(body);
}

let origin = '';
const server = createServer((req, res) => {
  const url = new URL(req.url || '/', origin);
  if (url.pathname === '/test/inspect') {
    try {
      const state = JSON.parse(readFileSync(stateFile, 'utf8'));
      return send(res, 200, {
        localPets: state.localPets || [],
        guests: state.guests || [],
        bubbles: state.bubbles || [],
        incomingVisits: state.incomingVisits || {},
        outgoingVisits: state.outgoingVisits || {},
        travelLog: state.travelLog || [],
        pendingUpgrade: state.pendingUpgrade || null,
        kidMemory: state.kidMemory || [],
        parentTitle: state.parentTitle || '家长',
        friendMemories: state.friendMemories || {},
        visitActivity: state.visitActivity || null,
        logLines,
      });
    } catch (error) {
      return send(res, 500, { error: String(error?.message || error) });
    }
  }
  if (url.pathname.startsWith('/dsh-desk-kid')) {
    const route = pluginRoutes.find((r) => r.path === '/dsh-desk-kid');
    if (!route) return send(res, 404, { ok: false, reason: 'plugin-route-missing' });
    return route.handler(req, res);
  }
  return send(res, 404, { ok: false, reason: 'not-found' });
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
origin = `http://127.0.0.1:${server.address().port}`;

// Receiver-dependent logger, mirroring Cordis LoggerService (regression guard).
const calls = [];
const real = {
  info(msg) { calls.push(['info', msg]); logLines.push(String(msg)); },
  warn(msg) { calls.push(['warn', msg]); logLines.push(String(msg)); },
  error(msg) { calls.push(['error', msg]); logLines.push(String(msg)); },
  debug(msg) { calls.push(['debug', msg]); },
};
const logger = {};
for (const level of ['info', 'warn', 'error', 'debug']) {
  logger[level] = function (msg) { return this._real[level](msg); };
}
logger._real = real;

const ctx = {
  logger,
  webServer: {
    getOrigin: () => origin,
    register(route) {
      pluginRoutes.push(route);
      return () => {
        const i = pluginRoutes.indexOf(route);
        if (i >= 0) pluginRoutes.splice(i, 1);
      };
    },
  },
  effect(fn) {
    const d = fn();
    if (typeof d === 'function') disposers.push(d);
    return d;
  },
};

apply(ctx, { ...config, tailnetImport: false });
// Wait until the plugin has booted.
const deadline = Date.now() + 5000;
while (!calls.some(([lvl, m]) => lvl === 'info' && m.includes('[dsh-desk-kid] ready')) && Date.now() < deadline) {
  await new Promise((r) => setTimeout(r, 30));
}
const ready = calls.some(([lvl, m]) => lvl === 'info' && m.includes('[dsh-desk-kid] ready'));
process.stdout.write(`RUNNER_READY ${JSON.stringify({ origin, ready, calls: logLines })}\n`);

function shutdown() {
  for (const d of disposers) {
    try { d(); } catch { /* ignore */ }
  }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 300).unref();
}
process.on('message', (msg) => {
  if (msg === 'stop') shutdown();
});
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

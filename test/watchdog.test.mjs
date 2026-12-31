// SPDX-License-Identifier: MIT
// Copyright (c) 2026 yuyukawa1
/**
 * Long-turn watchdog: an agent that is temporarily not registered must not
 * make the watchdog forget the turn; once it appears it still gets stopped.
 *
 * Usage: node test/watchdog.test.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'health-usage-watchdog-'));
process.env.DSH_PROFILE_DIR = base;
const stateDir = path.join(base, 'data', 'dsh-health-usage');
fs.mkdirSync(stateDir, { recursive: true });
const d = new Date();
const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
fs.writeFileSync(
  path.join(stateDir, 'state.json'),
  JSON.stringify({
    day,
    usedSec: 0,
    settings: { timerEnabled: true, taskWatchEnabled: true, taskWarnMinutes: 5, taskStopMinutes: 10 },
  }),
);

const realSetInterval = globalThis.setInterval;
const realNow = Date.now;
let tick = null;
globalThis.setInterval = (fn) => {
  tick = fn;
  return { unref() {} };
};

const { apply } = await import('../index.js');
const agents = new Map();
let sessionHandler = null;
let route = null;
const ctx = {
  logger: { info() {}, warn() {} },
  webServer: { register(config) { route = config.handler; return () => {}; } },
  on(name, fn) {
    if (name === 'session/event') sessionHandler = fn;
    return () => {};
  },
  effect(fn) {
    return fn();
  },
  get(name) {
    if (name === 'agents') return { get: (id) => agents.get(id) };
    return undefined;
  },
};

function stateRequest(method, port, body) {
  return new Promise((resolve) => {
    const request = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
    request.method = method;
    request.headers = { host: '127.0.0.1:' + port, origin: 'http://127.0.0.1:' + port };
    let status;
    route(request, {
      writeHead(code) { status = code; },
      end(json) { resolve({ status, state: json ? JSON.parse(json) : undefined }); },
    });
  });
}

try {
  let now = realNow();
  Date.now = () => now;
  apply(ctx);
  assert.equal(typeof sessionHandler, 'function');
  assert.equal(typeof tick, 'function');

  sessionHandler({ header: { id: 'sess-1', origin: 'main' } }, { type: 'turn/start' });
  const cancelled = [];
  agents.set('sess-1', {
    status: 'running',
    cancel() {
      cancelled.push('sess-1');
    },
  });
  now += 11 * 60 * 1000;

  // Auto-stop is off by default: a timed-out turn is only reminded by the client.
  tick();
  assert.deepEqual(cancelled, [], '自动停止默认关闭时不应取消超时的轮次');

  fs.writeFileSync(
    path.join(stateDir, 'state.json'),
    JSON.stringify({
      day,
      usedSec: 0,
      settings: {
        timerEnabled: true,
        taskWatchEnabled: true,
        taskAutoStopEnabled: true,
        taskWarnMinutes: 5,
        taskStopMinutes: 10,
      },
    }),
  );
  tick();
  assert.deepEqual(cancelled, ['sess-1'], '开启自动停止后超时的轮次应被取消');
  tick();
  assert.deepEqual(cancelled, ['sess-1'], '停止后不应重复取消');

  sessionHandler({ header: { id: 'sess-2', origin: 'main' } }, { type: 'turn/start' });
  now += 11 * 60 * 1000;

  // First tick: the agent lookup misses transiently.
  tick();
  agents.set('sess-2', {
    status: 'running',
    cancel() {
      cancelled.push('sess-2');
    },
  });
  tick();
  assert.deepEqual(cancelled, ['sess-1', 'sess-2'], 'agent 暂时查不到后，再次出现仍应被自动停止');
  const saved = await stateRequest('POST', 7101, {
    day, usedSec: 3, tokenAlerts: { 'sess-1': 160000000, 'sess-2': 1e15 },
  });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.state.tokenAlerts, { 'sess-1': 160000000, 'sess-2': 1e15 });
  const old = await stateRequest('POST', 7102, { day, usedSec: 8 });
  assert.deepEqual(old.state.tokenAlerts, saved.state.tokenAlerts);
  const stateFile = path.join(stateDir, 'state.json');
  assert.deepEqual(JSON.parse(fs.readFileSync(stateFile)).tokenAlerts, saved.state.tokenAlerts);
  apply(ctx); // Register a fresh Host instance reading the same profile.
  assert.deepEqual((await stateRequest('GET', 7103)).state.tokenAlerts, saved.state.tokenAlerts);

  fs.writeFileSync(stateFile, '{broken');
  assert.equal((await stateRequest('GET', 7103)).status, 200);
  assert.ok(fs.readdirSync(stateDir).some((name) => name.startsWith('state.json.corrupt-')));
  const recovered = await stateRequest('POST', 7103, { day, usedSec: 0, tokenAlerts: { 'sess-2': 1e15 } });
  assert.equal(recovered.status, 200);
  assert.deepEqual(recovered.state.tokenAlerts, { 'sess-2': 1e15 });
  console.log('all checks passed');
} finally {
  Date.now = realNow;
  globalThis.setInterval = realSetInterval;
  fs.rmSync(base, { recursive: true, force: true });
}

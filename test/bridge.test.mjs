// The JS bridge answers every call, in call order per method, a failed one too
// (`node --test test/`). It loads portalsdk/lib/web/portalsdk.js as Emscripten would, with the
// page's SDK, the heap and makeDynCall stubbed, and models main.cpp's per-method queue of waiting
// Lua callbacks: each answer goes to the oldest waiting call, (0, 0) arriving as nil.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const source = readFileSync(new URL('../portalsdk/lib/web/portalsdk.js', import.meta.url), 'utf8')
  // {{{ makeDynCall("vii", "cb") }}} is expanded by Emscripten into a call of the C function `cb`.
  .replace(/\{\{\{\s*makeDynCall\("v+i*",\s*"([^"]+)"\)\s*\}\}\}/g, '__dyn($1)');

function loadBridge(sdk) {
  const heap = new Map();
  let next = 8;
  const queues = {};
  let lib;
  const env = {
    window: { CryptoSteamSDK: sdk, PortalEmuSDK: {} },
    autoAddDeps: () => undefined,
    addToLibrary: (merged) => {
      lib = merged;
    },
    lengthBytesUTF8: (str) => Buffer.byteLength(str, 'utf8'),
    _malloc: () => {
      next += 8;
      return next;
    },
    stringToUTF8: (str, buffer) => heap.set(buffer, str),
    UTF8ToString: (pointer) => heap.get(pointer) ?? '',
    // main.cpp's Answer*: the oldest waiting Lua callback of the method gets the value.
    __dyn: (method) => (value) => {
      const answer = typeof value === 'number' && heap.has(value) ? JSON.parse(heap.get(value)) : value;
      queues[method].shift()(value === 0 ? null : answer);
    },
    console: { log: () => undefined, warn: () => undefined },
  };
  new Function(...Object.keys(env), source)(...Object.values(env));
  // Emscripten exposes `$PortalSDK` to the library's functions as the global `PortalSDK`.
  globalThis.PortalSDK = lib.$PortalSDK;

  /** The Lua call: queue a callback (main.cpp AddCall), then call the JS export with it. */
  return function lua(method, ...args) {
    return new Promise((resolve) => {
      (queues[method] ??= []).push(resolve);
      const pointers = args.map((arg) => {
        if (typeof arg !== 'string') return arg;
        next += 8;
        heap.set(next, JSON.stringify(arg));
        return next;
      });
      // The callback pointer is the same for every call of a method: here, its name.
      if (method === 'openPurchaseConfirmModal') lib[method](...pointers, method);
      else lib[method](method, ...pointers);
    });
  };
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test('two overlapping calls of one method each get their own answer, in call order', async () => {
  const first = deferred();
  const second = deferred();
  const answers = [first, second];
  const lua = loadBridge({ getProfile: () => answers.shift().promise });

  const one = lua('getProfile');
  const two = lua('getProfile');
  second.resolve({ id: 2 });
  first.resolve({ id: 1 });

  assert.deepEqual(await one, { id: 1 });
  assert.deepEqual(await two, { id: 2 });
});

test('a rejected call is answered with nil', async () => {
  const lua = loadBridge({
    getProfile: () => Promise.reject(new TypeError('Failed to fetch')),
    getBalance: () => Promise.reject(new TypeError('Failed to fetch')),
  });

  assert.equal(await lua('getProfile'), null);
  assert.equal(await lua('getBalance'), null);
});

test('a failed call does not hold the next call of the same method', async () => {
  let calls = 0;
  const lua = loadBridge({
    getBalance: () => {
      calls += 1;
      return calls === 1
        ? Promise.reject(new TypeError('Failed to fetch'))
        : Promise.resolve({ balance_gems: 7, balance_coins: 3 });
    },
  });

  assert.equal(await lua('getBalance'), null);
  assert.equal(await lua('getBalance'), 7);
  assert.equal(await lua('getBalanceCoins'), 3);
});

test('an SDK that throws before answering is a failed call, not a lost one', async () => {
  const lua = loadBridge({
    getConfig: () => {
      throw new Error('CryptoSteamSDK is not ready');
    },
  });

  assert.equal(await lua('getConfig'), null);
});

test('ads answer false on a failure', async () => {
  const lua = loadBridge({ requestRewardAd: () => Promise.reject(new Error('no ad')) });

  assert.equal(await lua('requestRewardAd', 0), false);
});

test('a purchase whose shop read fails answers the error status', async () => {
  const lua = loadBridge({ getShopItems: () => Promise.reject(new TypeError('Failed to fetch')) });

  assert.deepEqual(await lua('openPurchaseConfirmModal', 1, false, 0, 0, 0, 0), { status: 'error' });
});

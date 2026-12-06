import assert from 'node:assert/strict';
import { EventEmitter } from 'events';
import type { ClientRequest, IncomingMessage } from 'http';
import https from 'https';
import test from 'node:test';
import AlexaRemote from 'alexa-remote2';
import { createApplicationRuntime } from '../src/bootstrap/runtime';
import { openSession } from '../src/infrastructure/alexa/session';
import type { AlexaSession } from '../src/infrastructure/alexa/types';
import { OperationError } from '../src/shared/errors';
import { createHarness, installNetworkGuard, registration } from './helpers';

const COMMS_ID = 'comms-123';
const ALEXA_API_HOST = 'api.amazonalexa.com';

void test('createNotification reaches alerts and getConversations uses commsId', async () => {
  const restoreGuard = installNetworkGuard();
  const seen: { host?: string; path?: string }[] = [];
  https.request = ((options: https.RequestOptions, callback?: (res: IncomingMessage) => void) => {
    const host = typeof options.host === 'string' ? options.host : undefined;
    const requestPath = typeof options.path === 'string' ? options.path : undefined;
    seen.push({ host, path: requestPath });
    const req = new EventEmitter() as ClientRequest;
    req.write = (() => true) as ClientRequest['write'];
    req.end = (() => {
      const res = new EventEmitter() as IncomingMessage;
      res.statusCode = 200;
      res.headers = {};
      queueMicrotask(() => {
        callback?.(res);
        res.emit('data', Buffer.from(JSON.stringify(responseFor(host, requestPath))));
        res.emit('end');
      });
      return req;
    }) as ClientRequest['end'];
    return req;
  }) as typeof https.request;

  try {
    const alexa = await openSession(
      () => new AlexaRemote() as unknown as AlexaSession,
      registration(),
      'amazon.com.br',
      'pt-BR',
    );
    assert.equal(alexa.baseUrl, 'pitangui.amazon.com');
    await invoke(alexa, 'createNotification', [
      { trigger: { scheduledTime: '2026-01-01T00:00:00' }, extensions: [] },
    ]);
    await invoke(alexa, 'getConversations', [{}]);

    const alarm = seen.find((entry) => entry.path?.includes('/v1/alerts/alarms'));
    assert.ok(alarm, 'createNotification did not request /v1/alerts/alarms');
    assert.equal(alarm.host, ALEXA_API_HOST);
    const conversations = seen.find((entry) => entry.path?.includes('/conversations'));
    assert.ok(conversations, 'getConversations did not request conversations');
    assert.match(conversations.path ?? '', new RegExp(`/users/${COMMS_ID}/`));
    assert.equal((conversations.path ?? '').includes('undefined'), false);
  } finally {
    restoreGuard();
  }
});

function responseFor(host: string | undefined, requestPath: string | undefined): unknown {
  const target = `${host ?? ''}${requestPath ?? ''}`;
  if (requestPath?.startsWith('/api/endpoints')) {
    return { websiteApiUrl: 'https://pitangui.amazon.com', alexaApiUrl: `https://${ALEXA_API_HOST}` };
  }
  if (target.includes('/accounts')) return [{ commsId: COMMS_ID }];
  if (target.includes('/auth/token')) {
    return { access_token: 'test-access-token', token_type: 'bearer', expires_in: 3600 };
  }
  if (requestPath?.includes('/v1/alerts/alarms')) return { id: 'alarm-1' };
  if (requestPath?.includes('/conversations')) return { conversations: [] };
  return {};
}

function invoke(alexa: AlexaSession, name: string, args: unknown[]): Promise<unknown> {
  const method = alexa[name];
  if (typeof method !== 'function') throw new Error(`missing ${name}`);
  return new Promise((resolve, reject) => {
    method.call(alexa, ...args, (err: unknown, body: unknown) => {
      if (err) reject(err instanceof Error ? err : new Error('library call failed'));
      else resolve(body);
    });
  });
}

void test('pinned upstream transport does not retry failed mutations or accept arbitrary hosts', async () => {
  const restore = installNetworkGuard();
  let mutationRequests = 0;
  let unexpectedRequests = 0;
  https.request = ((options: https.RequestOptions, callback?: (res: IncomingMessage) => void) => {
    const host = typeof options.host === 'string' ? options.host : undefined;
    const requestPath = typeof options.path === 'string' ? options.path : undefined;
    if (host === 'attacker.invalid') unexpectedRequests++;
    const isMutation = requestPath?.includes('/v1/alerts/alarms') ?? false;
    if (isMutation) mutationRequests++;
    const req = new EventEmitter() as ClientRequest;
    req.write = (() => true) as ClientRequest['write'];
    req.end = (() => {
      const res = new EventEmitter() as IncomingMessage;
      res.statusCode = isMutation ? 503 : 200;
      res.headers = {};
      queueMicrotask(() => {
        callback?.(res);
        if (!isMutation) res.emit('data', Buffer.from(JSON.stringify(responseFor(host, requestPath))));
        res.emit('end');
      });
      return req;
    }) as ClientRequest['end'];
    return req;
  }) as typeof https.request;
  try {
    const alexa = await openSession(() => new AlexaRemote() as unknown as AlexaSession, registration(), 'amazon.com.br', 'pt-BR');
    await assert.rejects(invoke(alexa, 'createNotification', [
      { trigger: { scheduledTime: '2026-01-01T00:00:00' }, extensions: [] },
    ]));
    assert.equal(mutationRequests, 1);
    await assert.rejects(invoke(alexa, 'httpsGetCall', ['https://attacker.invalid/unsafe']), /supported Amazon host/);
    assert.equal(unexpectedRequests, 0);
  } finally {
    restore();
  }
});

type AmazonReply = { status: number; body?: unknown } | 'timeout';

/** Answer every library request with `reply`, without the network; returns the requested host + path list. */
function stubAmazon(reply: (host: string | undefined, requestPath: string | undefined) => AmazonReply): string[] {
  const requested: string[] = [];
  https.request = ((options: https.RequestOptions, callback?: (res: IncomingMessage) => void) => {
    const host = typeof options.host === 'string' ? options.host : undefined;
    const requestPath = typeof options.path === 'string' ? options.path : undefined;
    requested.push(`${host ?? ''}${requestPath ?? ''}`);
    const req = new EventEmitter() as ClientRequest;
    req.write = (() => true) as ClientRequest['write'];
    req.end = (() => {
      const outcome = reply(host, requestPath);
      queueMicrotask(() => {
        if (outcome === 'timeout') {
          req.emit('timeout');
          return;
        }
        const res = new EventEmitter() as IncomingMessage;
        res.statusCode = outcome.status;
        res.headers = {};
        callback?.(res);
        if (outcome.body !== undefined) res.emit('data', Buffer.from(JSON.stringify(outcome.body)));
        res.emit('end');
      });
      return req;
    }) as ClientRequest['end'];
    return req;
  }) as typeof https.request;
  return requested;
}

const isEndpointDiscovery = (requestPath: string | undefined): boolean => requestPath?.startsWith('/api/endpoints') ?? false;
const NEW_STYLE_ALARM = { trigger: { scheduledTime: '2026-01-01T00:00:00' }, extensions: [] };

const UNAVAILABLE = 'Alexa service endpoints are unavailable';
const DISCOVERY_FAILURES: { name: string; reply: AmazonReply; message: string }[] = [
  // alexa-remote2 reports a request timeout as an error.
  { name: 'the request times out', reply: 'timeout', message: UNAVAILABLE },
  // alexa-remote2 hands a non-2xx JSON body to the caller as a successful result.
  { name: 'Amazon answers HTTP 503 with a JSON error body',
    reply: { status: 503, body: { message: 'Service Unavailable' } }, message: UNAVAILABLE },
  { name: 'the answer has no alexaApiUrl',
    reply: { status: 200, body: { websiteApiUrl: 'https://pitangui.amazon.com' } }, message: UNAVAILABLE },
  // The pinned transport classifies throttling; that primary cause is kept.
  { name: 'Amazon throttles the request',
    reply: { status: 200, body: { message: 'Rate exceeded' } }, message: 'Alexa service rate limit exceeded' },
];

for (const failure of DISCOVERY_FAILURES) {
  void test(`openSession rejects when endpoint discovery fails: ${failure.name}`, async () => {
    const restore = installNetworkGuard();
    stubAmazon((host, requestPath) =>
      isEndpointDiscovery(requestPath) ? failure.reply : { status: 200, body: responseFor(host, requestPath) });
    try {
      await assert.rejects(
        openSession(() => new AlexaRemote() as unknown as AlexaSession, registration(), 'amazon.com.br', 'pt-BR'),
        (error: unknown) => {
          assert.ok(error instanceof OperationError, `expected an OperationError, got ${String(error)}`);
          assert.deepEqual({ code: error.code, message: error.message },
            { code: 'UPSTREAM_ERROR', message: failure.message });
          return true;
        },
      );
    } finally {
      restore();
    }
  });
}

void test('after a failed endpoint discovery, the next new-style alarm write opens a new session and reaches alerts', async () => {
  const restore = installNetworkGuard();
  let discoveries = 0;
  const requested = stubAmazon((host, requestPath) => {
    if (isEndpointDiscovery(requestPath) && ++discoveries === 1) return 'timeout';
    return { status: 200, body: responseFor(host, requestPath) };
  });
  const alarmWrites = (): number => requested.filter(entry => entry === `${ALEXA_API_HOST}/v1/alerts/alarms`).length;
  const harness = createHarness();
  const runtime = createApplicationRuntime(
    { ...harness.deps, createAlexaRemote: () => new AlexaRemote() as unknown as AlexaSession },
    { ...harness.runtimeOptions, transport: 'mcp' },
  );
  try {
    const first = await runtime.execute('createNotification', { notification: NEW_STYLE_ALARM });
    assert.deepEqual(first.ok ? first : { ok: first.ok, code: first.code, message: first.message },
      { ok: false, code: 'UPSTREAM_ERROR', message: UNAVAILABLE });
    assert.equal(alarmWrites(), 0, 'no alarm write may be sent while endpoints are unknown');

    const second = await runtime.execute('createNotification', { notification: NEW_STYLE_ALARM });
    assert.deepEqual(second.ok ? { ok: true } : second, { ok: true });
    assert.equal(discoveries, 2, 'the failed session must not be reused');
    assert.equal(alarmWrites(), 1);
  } finally {
    await runtime.shutdown();
    restore();
  }
});

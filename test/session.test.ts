import assert from 'node:assert/strict';
import { EventEmitter } from 'events';
import type { ClientRequest, IncomingMessage } from 'http';
import https from 'https';
import test from 'node:test';
import AlexaRemote from 'alexa-remote2';
import { openSession } from '../src/infrastructure/alexa/session';
import type { AlexaSession } from '../src/infrastructure/alexa/types';
import { installNetworkGuard, registration } from './helpers';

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

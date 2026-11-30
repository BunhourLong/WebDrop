import { test } from 'node:test';
import assert from 'node:assert/strict';
import { turnCredentialsPayloadSchema } from '@shared/events';
import { issueTurnCredentials } from './turn.service.js';

const config = {
  keyId: 'test-key-id',
  apiToken: 'not-a-real-token',
  ttlMs: 600_000,
};

// What Cloudflare returns: one STUN entry and one TURN entry.
const iceServers = [
  { urls: ['stun:stun.cloudflare.com:3478'] },
  {
    urls: ['turn:turn.cloudflare.com:3478?transport=udp'],
    username: 'issued-user',
    credential: 'issued-credential',
  },
];

function fakeFetch(response: () => Response) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchFn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return response();
  }) as unknown as typeof fetch;
  return { calls, fetchFn };
}

const json = (body: unknown, status = 201) =>
  new Response(JSON.stringify(body), { status });

test('TURN disabled: empty iceServers and no request', async () => {
  const { calls, fetchFn } = fakeFetch(() => json({ iceServers }));
  const result = await issueTurnCredentials(
    { ...config, keyId: '', apiToken: '' },
    fetchFn,
    1000,
  );
  assert.deepEqual(result, { iceServers: [], expiresAt: 1000 + config.ttlMs });
  assert.equal(calls.length, 0);
  assert.ok(turnCredentialsPayloadSchema.safeParse(result).success);
});

test('asks Cloudflare once and returns its ICE servers', async () => {
  const { calls, fetchFn } = fakeFetch(() => json({ iceServers }));
  const result = await issueTurnCredentials(config, fetchFn, 1000);

  assert.equal(calls.length, 1);
  const [{ url, init }] = calls as [{ url: string; init: RequestInit }];
  assert.equal(
    url,
    'https://rtc.live.cloudflare.com/v1/turn/keys/test-key-id' +
      '/credentials/generate-ice-servers',
  );
  assert.equal(init.method, 'POST');
  assert.deepEqual(init.headers, {
    Authorization: 'Bearer not-a-real-token',
    'Content-Type': 'application/json',
  });
  assert.deepEqual(JSON.parse(init.body as string), { ttl: 600 });
  assert.ok(init.signal instanceof AbortSignal);

  assert.deepEqual(result, { iceServers, expiresAt: 1000 + config.ttlMs });
  assert.ok(!JSON.stringify(result).includes(config.apiToken));
  assert.ok(turnCredentialsPayloadSchema.safeParse(result).success);
});

test('a non-2xx response throws, without the token', async () => {
  const { fetchFn } = fakeFetch(() => json({ error: 'nope' }, 401));
  await assert.rejects(issueTurnCredentials(config, fetchFn), (error) => {
    assert.ok(error instanceof Error);
    assert.ok(!error.message.includes(config.apiToken));
    return true;
  });
});

test('a malformed body throws', async () => {
  const bad = [{ iceServers: [{ urls: 42 }] }, { servers: [] }];
  for (const body of bad) {
    const { fetchFn } = fakeFetch(() => json(body));
    await assert.rejects(issueTurnCredentials(config, fetchFn));
  }
  const { fetchFn } = fakeFetch(
    () => new Response('not json', { status: 201 }),
  );
  await assert.rejects(issueTurnCredentials(config, fetchFn));
});

test('a failed request throws without the original message', async () => {
  const failures = [
    new TypeError(`"Bearer ${config.apiToken}\n" is an invalid header value`),
    new DOMException('timed out', 'TimeoutError'),
  ];
  for (const failure of failures) {
    const fetchFn = (async () => {
      throw failure;
    }) as unknown as typeof fetch;
    await assert.rejects(issueTurnCredentials(config, fetchFn), (error) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, new RegExp(`\\(${failure.name}\\)$`));
      assert.ok(!error.message.includes(config.apiToken));
      assert.ok(!error.stack?.includes(config.apiToken));
      assert.equal(error.cause, undefined);
      return true;
    });
  }
});

test('a TURN entry without username or credential throws', async () => {
  const bad = [
    [{ urls: 'turn:turn.test:3478' }],
    [{ urls: ['stun:s.test', 'turns:turn.test:5349'], username: 'u' }],
  ];
  for (const servers of bad) {
    const { fetchFn } = fakeFetch(() => json({ iceServers: servers }));
    await assert.rejects(issueTurnCredentials(config, fetchFn));
  }
  // STUN-only entries and an empty list are fine.
  for (const servers of [[{ urls: 'stun:s.test' }], []]) {
    const { fetchFn } = fakeFetch(() => json({ iceServers: servers }));
    const result = await issueTurnCredentials(config, fetchFn);
    assert.deepEqual(result.iceServers, servers);
  }
});

import { createHmac } from 'node:crypto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { turnCredentialsPayloadSchema } from '@shared/events';
import { issueTurnCredentials } from './turn.service.js';

const config = {
  urls: ['turn:turn.test:3478', 'turns:turn.test:5349'],
  secret: 'not-a-real-secret',
  ttlMs: 600_000,
};

test('issues coturn use-auth-secret credentials that expire after the TTL', () => {
  const now = 1_800_000_000_500;
  const result = issueTurnCredentials(config, 'peer-1', now);

  assert.equal(result.expiresAt, Math.floor((now + config.ttlMs) / 1000) * 1000);
  assert.equal(result.iceServers.length, 1);
  const [server] = result.iceServers;
  assert.deepEqual(server!.urls, config.urls);
  assert.equal(server!.username, `${Math.floor((now + config.ttlMs) / 1000)}:peer-1`);
  // What coturn computes from its static-auth-secret.
  const expected = createHmac('sha1', config.secret)
    .update(server!.username!)
    .digest('base64');
  assert.equal(server!.credential, expected);
  assert.ok(!JSON.stringify(result).includes(config.secret));
  assert.ok(turnCredentialsPayloadSchema.safeParse(result).success);
});

test('TURN disabled: empty iceServers, still a valid payload', () => {
  const result = issueTurnCredentials({ ...config, urls: [] }, 'peer-1', 1000);
  assert.deepEqual(result, { iceServers: [], expiresAt: 1000 + config.ttlMs });
  assert.ok(turnCredentialsPayloadSchema.safeParse(result).success);
});

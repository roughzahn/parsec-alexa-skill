'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { encodePlaybackToken, decodePlaybackToken } = require('../src/playback-token');

test('playback token round-trips the Gateway session and token', () => {
  const encoded = encodePlaybackToken('session-123', 'gateway-token-456');
  assert.deepEqual(decodePlaybackToken(encoded), {
    sessionId: 'session-123',
    playbackToken: 'gateway-token-456'
  });
});

test('playback token rejects malformed or unrelated tokens', () => {
  assert.equal(decodePlaybackToken(null), null);
  assert.equal(decodePlaybackToken('not-a-parsec-token'), null);
  assert.equal(decodePlaybackToken('p1.not-valid-json'), null);
});

test('playback token requires both values', () => {
  assert.throws(() => encodePlaybackToken('session-123', ''), /required/);
});

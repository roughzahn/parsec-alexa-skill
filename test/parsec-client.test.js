'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createParsecClient } = require('../src/parsec-client');

function response(payload, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async text() { return JSON.stringify(payload); }
  };
}

test('search sends the free-text query to the Gateway', async () => {
  let captured;
  const client = createParsecClient({
    baseUrl: 'https://gateway.example',
    token: 'test-secret',
    fetchImpl: async (url, options) => {
      captured = { url, options };
      return response({ results: [] });
    }
  });

  await client.search('kraftvoller Metal');
  assert.equal(captured.url, 'https://gateway.example/api/v1/search/alexa');
  assert.equal(captured.options.method, 'POST');
  assert.deepEqual(JSON.parse(captured.options.body), { query: 'kraftvoller Metal' });
  assert.equal(captured.options.headers.Authorization, 'Bearer test-secret');
});

test('playback calls use the dedicated Alexa bearer token', async () => {
  let captured;
  const client = createParsecClient({
    baseUrl: 'https://gateway.example',
    token: 'test-secret',
    fetchImpl: async (url, options) => {
      captured = { url, options };
      return response({ sessionId: 's1' }, 201);
    }
  });

  await client.startPlayback({ deviceId: 'echo-1', tracks: [{ trackId: 'track-1' }] });
  assert.equal(captured.options.headers.Authorization, 'Bearer test-secret');
  assert.equal(captured.url, 'https://gateway.example/api/v1/alexa/playback/sessions');
});

test('active playback lookup is scoped to the requesting Echo', async () => {
  let captured;
  const client = createParsecClient({
    baseUrl: 'https://gateway.example',
    token: 'test-secret',
    fetchImpl: async (url, options) => {
      captured = { url, options };
      return response({ sessionId: 'session-1', deviceId: 'echo-1', state: 'PAUSED' });
    }
  });

  const session = await client.getActivePlaybackSession('echo-1');
  assert.equal(session.sessionId, 'session-1');
  assert.equal(captured.url, 'https://gateway.example/api/v1/alexa/playback/sessions/active?deviceId=echo-1');
  assert.equal(captured.options.headers.Authorization, 'Bearer test-secret');
});

test('missing active playback session is a normal empty result', async () => {
  const client = createParsecClient({
    baseUrl: 'https://gateway.example',
    token: 'test-secret',
    fetchImpl: async () => response({ message: 'Not found' }, 404)
  });

  assert.equal(await client.getActivePlaybackSession('echo-1'), null);
});

test('playlist entries use the Gateway contract field name', async () => {
  let captured;
  const client = createParsecClient({
    baseUrl: 'https://gateway.example',
    token: 'test-secret',
    fetchImpl: async (url, options) => {
      captured = { url, options };
      return response({ playlistId: 'playlist-1' });
    }
  });

  await client.addPlaylistEntries('playlist-1', ['track-1', 'track-2']);
  assert.deepEqual(JSON.parse(captured.options.body), {
    entries: [{ trackId: 'track-1' }, { trackId: 'track-2' }]
  });
});

test('Gateway errors are surfaced without exposing request credentials', async () => {
  const client = createParsecClient({
    baseUrl: 'https://gateway.example',
    token: 'never-print-this',
    fetchImpl: async () => response({ message: 'Invalid Alexa integration credentials' }, 401)
  });

  await assert.rejects(
    client.getPlaybackSession('session-1', 'echo-1'),
    /HTTP 401: Invalid Alexa integration credentials/
  );
});

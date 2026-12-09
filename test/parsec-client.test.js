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

test('intent routing uses its own bearer token and sends conversation context', async () => {
  let captured;
  const client = createParsecClient({
    baseUrl: 'https://gateway.example',
    token: 'alexa-secret',
    intentToken: 'intent-secret',
    fetchImpl: async (url, options) => {
      captured = { url, options };
      return response({ intent: 'SEARCH_AND_PLAY', confidence: 0.94, parameters: { query: 'Daft Punk' } });
    }
  });

  const result = await client.routeIntent('Etwas ruhiger bitte', 'alexa-session-1', [
    { role: 'user', content: 'Spiel etwas von Daft Punk' }
  ]);

  assert.equal(result.intent, 'SEARCH_AND_PLAY');
  assert.equal(captured.url, 'https://gateway.example/api/v1/intent/route');
  assert.equal(captured.options.method, 'POST');
  assert.equal(captured.options.headers.Authorization, 'Bearer intent-secret');
  assert.notEqual(captured.options.headers.Authorization, 'Bearer alexa-secret');
  assert.deepEqual(JSON.parse(captured.options.body), {
    utterance: 'Etwas ruhiger bitte',
    conversationId: 'alexa-session-1',
    history: [{ role: 'user', content: 'Spiel etwas von Daft Punk' }]
  });
});

test('intent routing is disabled when its dedicated token is not configured', async () => {
  let called = false;
  const client = createParsecClient({
    baseUrl: 'https://gateway.example',
    token: 'alexa-secret',
    fetchImpl: async () => { called = true; return response({}); }
  });

  assert.equal(await client.routeIntent('Was läuft?', 'session-1'), null);
  assert.equal(called, false);
});

test('random library playback uses the dedicated Alexa bearer token', async () => {
  let captured;
  const client = createParsecClient({
    baseUrl: 'https://gateway.example',
    token: 'test-secret',
    fetchImpl: async (url, options) => {
      captured = { url, options };
      return response({ sessionId: 'random-session' }, 201);
    }
  });

  await client.startRandomPlayback({ deviceId: 'echo-1', alexaSessionId: 'alexa-session-1' });
  assert.equal(captured.url, 'https://gateway.example/api/v1/alexa/playback/random');
  assert.equal(captured.options.method, 'POST');
  assert.equal(captured.options.headers.Authorization, 'Bearer test-secret');
  assert.deepEqual(JSON.parse(captured.options.body), {
    deviceId: 'echo-1', alexaSessionId: 'alexa-session-1'
  });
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

test('Gateway requests log elapsed time and HTTP status without logging query text', async () => {
  const originalInfo = console.info;
  const messages = [];
  console.info = message => messages.push(message);

  try {
    const client = createParsecClient({
      baseUrl: 'https://gateway.example',
      token: 'test-secret',
      fetchImpl: async () => response({ results: [] })
    });

    await client.search('private search phrase');
  } finally {
    console.info = originalInfo;
  }

  assert.equal(messages.length, 1);
  assert.match(messages[0], /\[Parsec HTTP\] POST \/api\/v1\/search\/alexa durationMs=\d+ status=200/);
  assert.doesNotMatch(messages[0], /private search phrase|test-secret/);
});

test('aborted Gateway requests log their duration and timeout error', async () => {
  const originalInfo = console.info;
  const messages = [];
  console.info = message => messages.push(message);

  try {
    const client = createParsecClient({
      baseUrl: 'https://gateway.example',
      token: 'test-secret',
      fetchImpl: async () => {
        throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
      }
    });

    await assert.rejects(client.search('metal'), /aborted due to timeout/);
  } finally {
    console.info = originalInfo;
  }

  assert.equal(messages.length, 1);
  assert.match(messages[0], /durationMs=\d+ status=ERR error=TimeoutError: The operation was aborted due to timeout/);
  assert.doesNotMatch(messages[0], /metal|test-secret/);
});

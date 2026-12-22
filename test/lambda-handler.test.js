'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { encodePlaybackToken } = require('../src/playback-token');

let server;
let baseUrl;
let lambda;
let encodedToken;
const calls = [];
let searchResponseResults = [{ trackId: 'track-1', title: 'Test Song', artist: 'Test Artist' }];
let playlistInventory = [{ playlistId: 'playlist-1', name: 'Workout', entryCount: 2 }];
let trackSearchRequiresClarification = false;
let intentRouterStatus = 200;
let intentRouterPayload = {
  intent: 'SEARCH_AND_PLAY', confidence: 0.93,
  parameters: { query: 'kraftvoller Metal', clapQuery: 'powerful metal music', queryType: 'DISCOVERY' },
  requiresClarification: false, clarificationQuestion: null
};

function invoke(event) {
  return new Promise((resolve, reject) => {
    lambda(event, {}, (error, response) => error ? reject(error) : resolve(response));
  });
}

function sendJson(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(value));
}

async function readJson(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
}

function envelope(request, includeSession = true, sessionAttributes = {}) {
  const value = {
    version: '1.0',
    context: {
      System: {
        application: { applicationId: 'amzn1.ask.skill.test' },
        user: { userId: 'test-user' },
        device: { deviceId: 'echo-test', supportedInterfaces: { AudioPlayer: {} } }
      }
    },
    request: {
      requestId: `request-${request.type}`,
      timestamp: new Date().toISOString(),
      locale: 'de-DE',
      ...request
    }
  };

  if (includeSession) {
    value.session = {
      new: true,
      sessionId: 'alexa-session-test',
      application: { applicationId: 'amzn1.ask.skill.test' },
      user: { userId: 'test-user' },
      attributes: sessionAttributes
    };
  }
  return value;
}

test.before(async () => {
  server = http.createServer(async (req, res) => {
    const body = await readJson(req);
    calls.push({ method: req.method, url: req.url, headers: req.headers, body });

    if (req.url === '/api/v1/alexa/commands' && req.method === 'POST') {
      assert.equal(req.headers.authorization, 'Bearer integration-test-token');
      return sendJson(res, 202, { accepted: true });
    }

    if (req.url === '/api/v1/intent/route' && req.method === 'POST') {
      assert.equal(req.headers.authorization, 'Bearer intent-test-token');
      if (intentRouterStatus !== 200) {
        return sendJson(res, intentRouterStatus, { message: 'Intent router unavailable' });
      }
      return sendJson(res, 200, intentRouterPayload);
    }

    if (req.url === '/api/v1/search/alexa') {
      assert.equal(req.headers.authorization, 'Bearer integration-test-token');
      return sendJson(res, 200, {
        query: body.query,
        seconds: 0.02,
        results: searchResponseResults
      });
    }

    if (req.url === '/api/v1/search/track' && req.method === 'POST') {
      assert.equal(req.headers.authorization, 'Bearer integration-test-token');
      return sendJson(res, 200, {
        query: body.title + ' von ' + body.artist,
        seconds: 0,
        results: searchResponseResults,
        requiresClarification: trackSearchRequiresClarification
      });
    }

    if (req.url === '/api/v1/search') {
      return sendJson(res, 200, {
        query: body.query,
        seconds: 0.02,
        results: [{ trackId: 'track-1', title: 'Test Song', artist: 'Test Artist' }]
      });
    }

    if (req.url === '/api/v1/alexa/playback/random' && req.method === 'POST') {
      assert.equal(req.headers.authorization, 'Bearer integration-test-token');
      return sendJson(res, 201, {
        sessionId: 'session-random',
        state: 'PENDING',
        currentIndex: 0,
        queue: [{ title: 'Random Song', artist: 'Random Artist' }],
        audioItem: {
          title: 'Random Song',
          artist: 'Random Artist',
          url: 'https://music.example.test/api/v1/stream/random-ticket',
          token: 'random-gateway-token',
          offsetInMilliseconds: 0
        }
      });
    }

    if (req.url === '/api/v1/alexa/playback/sessions' && req.method === 'POST') {
      return sendJson(res, 201, {
        sessionId: 'session-123',
        audioItem: {
          title: 'Test Song',
          artist: 'Test Artist',
          url: 'https://music.example.test/api/v1/stream/ticket-1',
          token: 'gateway-token-1',
          offsetInMilliseconds: 0
        },
        queue: []
      });
    }

    if (req.url === '/api/v1/playlists' && req.method === 'GET') {
      return sendJson(res, 200, playlistInventory);
    }

    if (req.url.startsWith('/api/v1/alexa/playback/playlists/') && req.method === 'POST') {
      return sendJson(res, 201, {
        sessionId: 'session-playlist',
        audioItem: {
          title: 'Workout Opener',
          artist: 'Test Artist',
          url: 'https://music.example.test/api/v1/stream/playlist-ticket',
          token: 'playlist-gateway-token',
          offsetInMilliseconds: 0
        },
        queue: []
      });
    }

    if (req.url === '/api/v1/alexa/playback/sessions/session-123/events') {
      return sendJson(res, 200, {
        applied: true,
        result: 'ADVANCED',
        nextItem: {
          sessionId: 'session-123',
          audioItem: {
            title: 'Next Song',
            artist: 'Next Artist',
            url: 'https://music.example.test/api/v1/stream/ticket-2',
            token: 'gateway-token-2',
            offsetInMilliseconds: 0
          }
        }
      });
    }

    if (req.url === '/api/v1/alexa/playback/sessions/active?deviceId=echo-test') {
      return sendJson(res, 200, {
        sessionId: 'session-123',
        deviceId: 'echo-test',
        state: 'PLAYING',
        version: 3,
        playbackToken: 'gateway-token-2',
        currentIndex: 0,
        queue: [{ title: 'Now Playing Song', artist: 'Now Playing Artist', album: 'Album' }],
        offsetMs: 1200
      });
    }

    if (req.url === '/api/v1/alexa/playback/sessions/session-123/commands') {
      assert.equal(req.headers.authorization, 'Bearer integration-test-token');
      assert.equal(body.command, 'pause');
      return sendJson(res, 200, { sessionId: 'session-123', state: 'PAUSED' });
    }

    return sendJson(res, 404, { message: 'Not found' });
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  process.env.PARSEC_GATEWAY_BASE_URL = baseUrl;
  process.env.PARSEC_ALEXA_INTERNAL_TOKEN = 'integration-test-token';
  process.env.PARSEC_INTENT_SHADOW_ENABLED = 'false';
  delete process.env.ALEXA_SKILL_ID;
  lambda = require('../src/index').handler;
});

test.after(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
});

test('LaunchRequest starts a random library queue immediately', async () => {
  const response = await invoke(envelope({ type: 'LaunchRequest' }));
  assert.equal(response.response.directives[0].type, 'AudioPlayer.Play');
  assert.equal(response.response.directives[0].audioItem.stream.url, 'https://music.example.test/api/v1/stream/random-ticket');
  assert.match(response.response.outputSpeech.ssml, /Random Song/);
  const call = calls.find(item => item.url === '/api/v1/alexa/playback/random');
  assert.deepEqual(call.body, { deviceId: 'echo-test', alexaSessionId: 'alexa-session-test' });
});

test('German free-text search starts Echo playback using the Gateway ticket', async () => {
  const response = await invoke(envelope({
    type: 'IntentRequest',
    intent: {
      name: 'SearchAndPlayIntent',
      confirmationStatus: 'NONE',
      slots: { query: { name: 'query', value: 'kraftvoller Metal', confirmationStatus: 'NONE' } }
    }
  }));

  const directive = response.response.directives[0];
  assert.equal(directive.type, 'AudioPlayer.Play');
  assert.equal(directive.playBehavior, 'REPLACE_ALL');
  assert.equal(directive.audioItem.stream.url, 'https://music.example.test/api/v1/stream/ticket-1');
  assert.match(response.response.outputSpeech.ssml, /Test Song/);
  encodedToken = directive.audioItem.stream.token;

  const searchCall = calls.find(call => call.url === '/api/v1/search/alexa');
  assert.deepEqual(searchCall.body, { query: 'kraftvoller Metal' });
  const startCall = calls.find(call => call.url === '/api/v1/alexa/playback/sessions');
  assert.equal(startCall.headers.authorization, 'Bearer integration-test-token');
  assert.equal(startCall.body.deviceId, 'echo-test');
});

test('SearchAndPlayIntent strips the filler word etwas before sending the query to CLAP', async () => {
  await invoke(envelope({
    type: 'IntentRequest',
    intent: {
      name: 'SearchAndPlayIntent',
      confirmationStatus: 'NONE',
      slots: { query: { name: 'query', value: 'etwas drum and bass', confirmationStatus: 'NONE' } }
    }
  }));

  const diagnosticCall = calls.filter(call => call.url === '/api/v1/alexa/commands').at(-1);
  const searchCall = calls.filter(call => call.url === '/api/v1/search/alexa').at(-1);
  assert.equal(diagnosticCall.body.recognizedText, 'etwas drum and bass');
  assert.equal(diagnosticCall.body.effectiveQuery, 'drum and bass');
  assert.deepEqual(searchCall.body, { query: 'drum and bass' });
});

test('Alexa diagnostics contain the recognized slot, effective query and ranked search results', async () => {
  await invoke(envelope({
    type: 'IntentRequest',
    intent: {
      name: 'SearchAndPlayIntent',
      confirmationStatus: 'NONE',
      slots: { query: { name: 'query', value: 'kraftvoller Metal', confirmationStatus: 'NONE' } }
    }
  }));

  const diagnosticCall = calls.filter(call => call.url === '/api/v1/alexa/commands').at(-1);
  assert.equal(diagnosticCall.body.intentName, 'SearchAndPlayIntent');
  assert.equal(diagnosticCall.body.recognizedText, 'kraftvoller Metal');
  assert.equal(diagnosticCall.body.effectiveQuery, 'kraftvoller Metal');
  assert.equal(diagnosticCall.body.search.resultCount, 1);
  assert.equal(diagnosticCall.body.search.results[0].title, 'Test Song');
});


test('Groq active planning sends German metadata query and English CLAP query separately', async () => {
  process.env.PARSEC_INTENT_EXECUTION_ENABLED = 'true';
  process.env.PARSEC_INTENT_INTERNAL_TOKEN = 'intent-test-token';
  const previousPayload = intentRouterPayload;
  intentRouterPayload = {
    intent: 'SEARCH_AND_PLAY', confidence: 0.96,
    parameters: { query: 'entspannte Jazzmusik ohne Gesang', clapQuery: 'relaxing instrumental jazz music, no vocals', queryType: 'DISCOVERY' },
    requiresClarification: false, clarificationQuestion: null
  };
  try {
    const response = await invoke(envelope({
      type: 'IntentRequest',
      intent: {
        name: 'SearchAndPlayIntent',
        confirmationStatus: 'NONE',
        slots: { query: { name: 'query', value: 'etwas ruhiger bitte', confirmationStatus: 'NONE' } }
      }
    }));

    assert.equal(response.response.directives[0].type, 'AudioPlayer.Play');
    const routeCall = calls.filter(call => call.url === '/api/v1/intent/route').at(-1);
    assert.deepEqual(routeCall.body, {
      utterance: 'etwas ruhiger bitte',
      conversationId: 'alexa-session-test'
    });
    const searchCall = calls.filter(call => call.url === '/api/v1/search/alexa').at(-1);
    assert.deepEqual(searchCall.body, { query: 'entspannte Jazzmusik ohne Gesang', semanticQuery: 'relaxing instrumental jazz music, no vocals' });
    const diagnosticCall = calls.filter(call => call.url === '/api/v1/alexa/commands').at(-1);
    assert.deepEqual(diagnosticCall.body.intentPlan, {
      status: 'ACCEPTED', intent: 'SEARCH_AND_PLAY', confidence: 0.96,
      clapQuery: 'relaxing instrumental jazz music, no vocals'
    });
  } finally {
    intentRouterPayload = previousPayload;
    process.env.PARSEC_INTENT_EXECUTION_ENABLED = 'false';
    delete process.env.PARSEC_INTENT_INTERNAL_TOKEN;
  }
});

test('Groq HTTP failure stops search and tells Alexa that the Groq call failed', async () => {
  process.env.PARSEC_INTENT_EXECUTION_ENABLED = 'true';
  process.env.PARSEC_INTENT_INTERNAL_TOKEN = 'intent-test-token';
  intentRouterStatus = 401;
  const searchCountBefore = calls.filter(call => call.url === '/api/v1/search/alexa').length;
  try {
    const response = await invoke(envelope({
      type: 'IntentRequest',
      intent: { name: 'SearchAndPlayIntent', confirmationStatus: 'NONE',
        slots: { query: { name: 'query', value: 'kraftvoller Metal', confirmationStatus: 'NONE' } } }
    }));
    assert.match(response.response.outputSpeech.ssml, /Groq-Aufruf ist fehlgeschlagen/);
    assert.equal(response.response.directives?.length || 0, 0);
    assert.equal(calls.filter(call => call.url === '/api/v1/search/alexa').length, searchCountBefore);
    const diagnostic = calls.filter(call => call.url === '/api/v1/alexa/commands').at(-1).body;
    assert.equal(diagnostic.outcome, 'GROQ_INTENT_FAILED');
    assert.equal(diagnostic.groqError.status, 401);
  } finally {
    intentRouterStatus = 200;
    process.env.PARSEC_INTENT_EXECUTION_ENABLED = 'false';
    delete process.env.PARSEC_INTENT_INTERNAL_TOKEN;
  }
});

test('Missing Groq token is a hard failure and never falls back to German search', async () => {
  process.env.PARSEC_INTENT_EXECUTION_ENABLED = 'true';
  delete process.env.PARSEC_INTENT_INTERNAL_TOKEN;
  const searchCountBefore = calls.filter(call => call.url === '/api/v1/search/alexa').length;
  try {
    const response = await invoke(envelope({
      type: 'IntentRequest',
      intent: { name: 'SearchAndPlayIntent', confirmationStatus: 'NONE',
        slots: { query: { name: 'query', value: 'Jazz', confirmationStatus: 'NONE' } } }
    }));
    assert.match(response.response.outputSpeech.ssml, /Groq-Aufruf ist fehlgeschlagen/);
    assert.equal(calls.filter(call => call.url === '/api/v1/search/alexa').length, searchCountBefore);
    const diagnostic = calls.filter(call => call.url === '/api/v1/alexa/commands').at(-1).body;
    assert.equal(diagnostic.outcome, 'GROQ_INTENT_FAILED');
    assert.match(diagnostic.groqError.message, /TOKEN is not configured/);
  } finally {
    process.env.PARSEC_INTENT_EXECUTION_ENABLED = 'false';
  }
});

test('SimilarMusicIntent also stops when Groq is unavailable', async () => {
  process.env.PARSEC_INTENT_EXECUTION_ENABLED = 'true';
  process.env.PARSEC_INTENT_INTERNAL_TOKEN = 'intent-test-token';
  intentRouterStatus = 401;
  const searchCountBefore = calls.filter(call => call.url === '/api/v1/search/alexa').length;
  try {
    const response = await invoke(envelope({
      type: 'IntentRequest',
      intent: { name: 'SimilarMusicIntent', confirmationStatus: 'NONE',
        slots: { query: { name: 'query', value: 'Daft Punk', confirmationStatus: 'NONE' } } }
    }));
    assert.match(response.response.outputSpeech.ssml, /Groq-Aufruf ist fehlgeschlagen/);
    assert.equal(calls.filter(call => call.url === '/api/v1/search/alexa').length, searchCountBefore);
    const diagnostic = calls.filter(call => call.url === '/api/v1/alexa/commands').at(-1).body;
    assert.equal(diagnostic.outcome, 'GROQ_INTENT_FAILED');
    assert.equal(diagnostic.groqError.status, 401);
  } finally {
    intentRouterStatus = 200;
    process.env.PARSEC_INTENT_EXECUTION_ENABLED = 'false';
    delete process.env.PARSEC_INTENT_INTERNAL_TOKEN;
  }
});

test('Groq active planning receives the previous Alexa conversation turns', async () => {
  process.env.PARSEC_INTENT_EXECUTION_ENABLED = 'true';
  process.env.PARSEC_INTENT_INTERNAL_TOKEN = 'intent-test-token';
  try {
    await invoke(envelope({
      type: 'IntentRequest',
      intent: {
        name: 'SearchAndPlayIntent',
        confirmationStatus: 'NONE',
        slots: { query: { name: 'query', value: 'nicht ganz so hektisch', confirmationStatus: 'NONE' } }
      }
    }, true, {
      parsecConversationHistory: [
        { role: 'user', content: 'Spiel etwas von Daft Punk.' },
        { role: 'assistant', content: 'Gerne, ich suche etwas von Daft Punk.' }
      ]
    }));

    const routeCall = calls.filter(call => call.url === '/api/v1/intent/route').at(-1);
    assert.equal(routeCall.body.utterance, 'nicht ganz so hektisch');
    assert.deepEqual(routeCall.body.history, [
      { role: 'user', content: 'Spiel etwas von Daft Punk.' },
      { role: 'assistant', content: 'Gerne, ich suche etwas von Daft Punk.' }
    ]);
    const diagnosticCall = calls.filter(call => call.url === '/api/v1/alexa/commands').at(-1);
    assert.deepEqual(diagnosticCall.body.groqInput, {
      utterance: 'nicht ganz so hektisch',
      history: [
        { role: 'user', content: 'Spiel etwas von Daft Punk.' },
        { role: 'assistant', content: 'Gerne, ich suche etwas von Daft Punk.' }
      ]
    });
  } finally {
    process.env.PARSEC_INTENT_EXECUTION_ENABLED = 'false';
    delete process.env.PARSEC_INTENT_INTERNAL_TOKEN;
  }
});

test('Groq can route a free-text request to the existing now-playing action', async () => {
  process.env.PARSEC_INTENT_EXECUTION_ENABLED = 'true';
  process.env.PARSEC_INTENT_INTERNAL_TOKEN = 'intent-test-token';
  const previousPayload = intentRouterPayload;
  intentRouterPayload = {
    intent: 'NOW_PLAYING', confidence: 0.99, parameters: {},
    requiresClarification: false, clarificationQuestion: null
  };
  try {
    const searchesBefore = calls.filter(call => call.url === '/api/v1/search/alexa').length;
    const response = await invoke(envelope({
      type: 'IntentRequest',
      intent: {
        name: 'SearchAndPlayIntent',
        confirmationStatus: 'NONE',
        slots: { query: { name: 'query', value: 'Was läuft gerade?', confirmationStatus: 'NONE' } }
      }
    }));

    assert.match(response.response.outputSpeech.ssml, /Now Playing Song/);
    assert.match(response.response.outputSpeech.ssml, /Now Playing Artist/);
    assert.equal(response.response.directives, undefined);
    assert.equal(calls.filter(call => call.url === '/api/v1/search/alexa').length, searchesBefore);
  } finally {
    intentRouterPayload = previousPayload;
    process.env.PARSEC_INTENT_EXECUTION_ENABLED = 'false';
    delete process.env.PARSEC_INTENT_INTERNAL_TOKEN;
  }
});

test('Groq can route a free-text request to the existing pause action', async () => {
  process.env.PARSEC_INTENT_EXECUTION_ENABLED = 'true';
  process.env.PARSEC_INTENT_INTERNAL_TOKEN = 'intent-test-token';
  const previousPayload = intentRouterPayload;
  intentRouterPayload = {
    intent: 'PAUSE', confidence: 0.98, parameters: {},
    requiresClarification: false, clarificationQuestion: null
  };
  try {
    const response = await invoke(envelope({
      type: 'IntentRequest',
      intent: {
        name: 'SearchAndPlayIntent',
        confirmationStatus: 'NONE',
        slots: { query: { name: 'query', value: 'Mach mal Pause', confirmationStatus: 'NONE' } }
      }
    }));

    assert.match(response.response.outputSpeech.ssml, /Pausiert/);
    const commandCall = calls.filter(call => call.url === '/api/v1/alexa/playback/sessions/session-123/commands').at(-1);
    assert.equal(commandCall.body.command, 'pause');
  } finally {
    intentRouterPayload = previousPayload;
    process.env.PARSEC_INTENT_EXECUTION_ENABLED = 'false';
    delete process.env.PARSEC_INTENT_INTERNAL_TOKEN;
  }
});

test('Groq can route a free-text request to an existing playlist', async () => {
  process.env.PARSEC_INTENT_EXECUTION_ENABLED = 'true';
  process.env.PARSEC_INTENT_INTERNAL_TOKEN = 'intent-test-token';
  const previousPayload = intentRouterPayload;
  intentRouterPayload = {
    intent: 'PLAY_PLAYLIST', confidence: 0.98, parameters: { playlistName: 'Workout' },
    requiresClarification: false, clarificationQuestion: null
  };
  try {
    const response = await invoke(envelope({
      type: 'IntentRequest',
      intent: {
        name: 'SearchAndPlayIntent',
        confirmationStatus: 'NONE',
        slots: { query: { name: 'query', value: 'Spiel meine Trainingsplaylist', confirmationStatus: 'NONE' } }
      }
    }));

    assert.equal(response.response.directives[0].type, 'AudioPlayer.Play');
    assert.match(response.response.outputSpeech.ssml, /Playlist Workout/);
    const playlistCall = calls.find(call => call.url === '/api/v1/alexa/playback/playlists/playlist-1');
    assert.deepEqual(playlistCall.body, { deviceId: 'echo-test', alexaSessionId: 'alexa-session-test' });
  } finally {
    intentRouterPayload = previousPayload;
    process.env.PARSEC_INTENT_EXECUTION_ENABLED = 'false';
    delete process.env.PARSEC_INTENT_INTERNAL_TOKEN;
  }
});

test('Groq clarification prevents an ambiguous request from reaching music search', async () => {
  process.env.PARSEC_INTENT_EXECUTION_ENABLED = 'true';
  process.env.PARSEC_INTENT_INTERNAL_TOKEN = 'intent-test-token';
  const previousPayload = intentRouterPayload;
  intentRouterPayload = {
    intent: 'UNKNOWN', confidence: 0.2, parameters: {},
    requiresClarification: true, clarificationQuestion: 'Was genau möchtest du hören?'
  };
  try {
    const before = calls.filter(call => call.url === '/api/v1/search/alexa').length;
    const response = await invoke(envelope({
      type: 'IntentRequest',
      intent: {
        name: 'SearchAndPlayIntent',
        confirmationStatus: 'NONE',
        slots: { query: { name: 'query', value: 'Mach mal was Ordentliches', confirmationStatus: 'NONE' } }
      }
    }));

    assert.match(response.response.outputSpeech.ssml, /Was genau möchtest du hören/);
    assert.equal(calls.filter(call => call.url === '/api/v1/search/alexa').length, before);
  } finally {
    intentRouterPayload = previousPayload;
    process.env.PARSEC_INTENT_EXECUTION_ENABLED = 'false';
    delete process.env.PARSEC_INTENT_INTERNAL_TOKEN;
  }
});

test('optional intent shadow classifies the utterance without changing Alexa playback', async () => {
  process.env.PARSEC_INTENT_SHADOW_ENABLED = 'true';
  process.env.PARSEC_INTENT_INTERNAL_TOKEN = 'intent-test-token';
  try {
    const response = await invoke(envelope({
      type: 'IntentRequest',
      intent: {
        name: 'SearchAndPlayIntent',
        confirmationStatus: 'NONE',
        slots: { query: { name: 'query', value: 'kraftvoller Metal', confirmationStatus: 'NONE' } }
      }
    }));

    assert.equal(response.response.directives[0].type, 'AudioPlayer.Play');
    assert.equal(response.response.directives[0].audioItem.stream.url, 'https://music.example.test/api/v1/stream/ticket-1');
    const shadowCall = calls.filter(call => call.url === '/api/v1/intent/route').at(-1);
    assert.deepEqual(shadowCall.body, { utterance: 'kraftvoller Metal' });
    const diagnosticCall = calls.filter(call => call.url === '/api/v1/alexa/commands').at(-1);
    assert.deepEqual(diagnosticCall.body.intentShadow, {
      status: 'CLASSIFIED',
      intent: 'SEARCH_AND_PLAY',
      confidence: 0.93,
      requiresClarification: false
    });
  } finally {
    process.env.PARSEC_INTENT_SHADOW_ENABLED = 'false';
    delete process.env.PARSEC_INTENT_INTERNAL_TOKEN;
  }
});


test('unavailable intent router never interrupts normal Alexa playback', async () => {
  process.env.PARSEC_INTENT_SHADOW_ENABLED = 'true';
  process.env.PARSEC_INTENT_INTERNAL_TOKEN = 'intent-test-token';
  intentRouterStatus = 503;
  try {
    const response = await invoke(envelope({
      type: 'IntentRequest',
      intent: {
        name: 'SearchAndPlayIntent',
        confirmationStatus: 'NONE',
        slots: { query: { name: 'query', value: 'kraftvoller Metal', confirmationStatus: 'NONE' } }
      }
    }));

    assert.equal(response.response.directives[0].type, 'AudioPlayer.Play');
    const diagnosticCall = calls.filter(call => call.url === '/api/v1/alexa/commands').at(-1);
    assert.deepEqual(diagnosticCall.body.intentShadow, { status: 'UNAVAILABLE' });
  } finally {
    intentRouterStatus = 200;
    process.env.PARSEC_INTENT_SHADOW_ENABLED = 'false';
    delete process.env.PARSEC_INTENT_INTERNAL_TOKEN;
  }
});

test('NowPlayingIntent reports the current title and artist without changing playback', async () => {
  const commandCallsBefore = calls.filter(item => item.url.endsWith('/sessions/session-123/commands')).length;
  const response = await invoke(envelope({
    type: 'IntentRequest',
    intent: { name: 'NowPlayingIntent', confirmationStatus: 'NONE', slots: {} }
  }));

  assert.match(response.response.outputSpeech.ssml, /Now Playing Song/);
  assert.match(response.response.outputSpeech.ssml, /Now Playing Artist/);
  assert.equal(response.response.directives, undefined);
  assert.equal(response.response.shouldEndSession, false);
  assert.equal(calls.filter(item => item.url.endsWith('/sessions/session-123/commands')).length, commandCallsBefore);
});

test('SimilarMusicIntent adds a German similarity prompt before sending it to CLAP', async () => {
  const response = await invoke(envelope({
    type: 'IntentRequest',
    intent: {
      name: 'SimilarMusicIntent',
      confirmationStatus: 'NONE',
      slots: { query: { name: 'query', value: 'Daft Punk', confirmationStatus: 'NONE' } }
    }
  }));

  assert.equal(response.response.directives[0].type, 'AudioPlayer.Play');
  const searchCalls = calls.filter(call => call.url === '/api/v1/search/alexa');
  assert.deepEqual(searchCalls.at(-1).body, { query: 'Musik ähnlich wie Daft Punk' });
});


test('SimilarMusicIntent uses Groq English CLAP text while retaining the German metadata query', async () => {
  process.env.PARSEC_INTENT_EXECUTION_ENABLED = 'true';
  process.env.PARSEC_INTENT_INTERNAL_TOKEN = 'intent-test-token';
  const previousPayload = intentRouterPayload;
  intentRouterPayload = {
    intent: 'PLAY_SIMILAR', confidence: 0.96,
    parameters: { query: 'Musik ähnlich wie Daft Punk', clapQuery: 'music similar to Daft Punk', queryType: 'DISCOVERY' },
    requiresClarification: false, clarificationQuestion: null
  };
  try {
    await invoke(envelope({
      type: 'IntentRequest',
      intent: { name: 'SimilarMusicIntent', confirmationStatus: 'NONE',
        slots: { query: { name: 'query', value: 'Daft Punk', confirmationStatus: 'NONE' } } }
    }));
    const routeCall = calls.filter(call => call.url === '/api/v1/intent/route').at(-1);
    assert.equal(routeCall.body.utterance, 'Musik ähnlich wie Daft Punk');
    const searchCall = calls.filter(call => call.url === '/api/v1/search/alexa').at(-1);
    assert.deepEqual(searchCall.body, {
      query: 'Musik ähnlich wie Daft Punk', semanticQuery: 'music similar to Daft Punk'
    });
    const diagnosticCall = calls.filter(call => call.url === '/api/v1/alexa/commands').at(-1);
    assert.equal(diagnosticCall.body.intentPlan.clapQuery, 'music similar to Daft Punk');
  } finally {
    intentRouterPayload = previousPayload;
    process.env.PARSEC_INTENT_EXECUTION_ENABLED = 'false';
    delete process.env.PARSEC_INTENT_INTERNAL_TOKEN;
  }
});

test('ListPlaylistsIntent reads playlist names from the Gateway', async () => {
  const response = await invoke(envelope({
    type: 'IntentRequest',
    intent: { name: 'ListPlaylistsIntent', confirmationStatus: 'NONE', slots: {} }
  }));
  assert.match(response.response.outputSpeech.ssml, /Workout/);
  const call = calls.filter(item => item.url === '/api/v1/playlists').at(-1);
  assert.equal(call.method, 'GET');
  assert.equal(call.headers.authorization, 'Bearer integration-test-token');
});

test('PlayPlaylistIntent normalizes punctuation and case before exact playlist matching', async () => {
  const response = await invoke(envelope({
    type: 'IntentRequest',
    intent: {
      name: 'PlayPlaylistIntent',
      confirmationStatus: 'NONE',
      slots: { playlistName: { name: 'playlistName', value: 'wOrKoUt!!!', confirmationStatus: 'NONE' } }
    }
  }));
  assert.equal(response.response.directives[0].type, 'AudioPlayer.Play');
  const diagnostic = calls.filter(item => item.url === '/api/v1/alexa/commands').at(-1).body;
  assert.equal(diagnostic.outcome, 'PLAYLIST_PLAYBACK_STARTED');
  assert.equal(diagnostic.playlistName, 'Workout');
  assert.equal(diagnostic.playlistMatchScore, 1);
});

test('PlayPlaylistIntent matches the spoken name against a playlist filename without its extension', async () => {
  const previousInventory = playlistInventory;
  playlistInventory = [
    { playlistId: 'playlist-best-b-file', name: 'best b.m3u', entryCount: 3 },
    { playlistId: 'playlist-chill-file', name: 'Chill.m3u8', entryCount: 4 }
  ];
  try {
    const response = await invoke(envelope({
      type: 'IntentRequest',
      intent: {
        name: 'PlayPlaylistIntent',
        confirmationStatus: 'NONE',
        slots: { playlistName: { name: 'playlistName', value: 'best b.', confirmationStatus: 'NONE' } }
      }
    }));
    assert.equal(response.response.directives[0].type, 'AudioPlayer.Play');
    const playbackCall = calls.filter(item => item.url === '/api/v1/alexa/playback/playlists/playlist-best-b-file').at(-1);
    assert.ok(playbackCall);
    const diagnostic = calls.filter(item => item.url === '/api/v1/alexa/commands').at(-1).body;
    assert.equal(diagnostic.outcome, 'PLAYLIST_PLAYBACK_STARTED');
    assert.equal(diagnostic.playlistName, 'best b.m3u');
    assert.equal(diagnostic.playlistMatchScore, 1);
  } finally {
    playlistInventory = previousInventory;
  }
});

test('PlayPlaylistIntent fuzzy-matches against extensionless playlist filenames without Groq or CLAP', async () => {
  const previousInventory = playlistInventory;
  const previousGroq = process.env.PARSEC_INTENT_EXECUTION_ENABLED;
  playlistInventory = [
    { playlistId: 'playlist-best-b-file', name: 'best b.m3u', entryCount: 3 },
    { playlistId: 'playlist-chill-file', name: 'Chill.m3u8', entryCount: 4 }
  ];
  process.env.PARSEC_INTENT_EXECUTION_ENABLED = 'true';
  process.env.PARSEC_INTENT_INTERNAL_TOKEN = 'intent-test-token';
  const groqCallsBefore = calls.filter(item => item.url === '/api/v1/intent/route').length;
  const clapCallsBefore = calls.filter(item => item.url === '/api/v1/search/alexa').length;
  try {
    const response = await invoke(envelope({
      type: 'IntentRequest',
      intent: {
        name: 'PlayPlaylistIntent',
        confirmationStatus: 'NONE',
        slots: { playlistName: { name: 'playlistName', value: 'best bee.', confirmationStatus: 'NONE' } }
      }
    }));
    assert.equal(response.response.directives[0].type, 'AudioPlayer.Play');
    const playbackCall = calls.filter(item => item.url === '/api/v1/alexa/playback/playlists/playlist-best-b-file').at(-1);
    assert.ok(playbackCall);
    assert.equal(calls.filter(item => item.url === '/api/v1/intent/route').length, groqCallsBefore);
    assert.equal(calls.filter(item => item.url === '/api/v1/search/alexa').length, clapCallsBefore);
    const diagnostic = calls.filter(item => item.url === '/api/v1/alexa/commands').at(-1).body;
    assert.equal(diagnostic.outcome, 'PLAYLIST_PLAYBACK_STARTED');
    assert.equal(diagnostic.playlistName, 'best b.m3u');
    assert.ok(diagnostic.playlistMatchScore >= 0.72);
    assert.ok(diagnostic.playlistMatchScore < 1);
  } finally {
    playlistInventory = previousInventory;
    if (previousGroq === undefined) delete process.env.PARSEC_INTENT_EXECUTION_ENABLED;
    else process.env.PARSEC_INTENT_EXECUTION_ENABLED = previousGroq;
    delete process.env.PARSEC_INTENT_INTERNAL_TOKEN;
  }
});

test('PlayPlaylistIntent fuzzy-matches a clear single typo without calling Groq or CLAP', async () => {
  const previousInventory = playlistInventory;
  const previousGroq = process.env.PARSEC_INTENT_EXECUTION_ENABLED;
  playlistInventory = [
    { playlistId: 'playlist-best-b', name: 'Best B', entryCount: 3 },
    { playlistId: 'playlist-chill', name: 'Chill', entryCount: 4 }
  ];
  process.env.PARSEC_INTENT_EXECUTION_ENABLED = 'true';
  process.env.PARSEC_INTENT_INTERNAL_TOKEN = 'intent-test-token';
  const groqCallsBefore = calls.filter(item => item.url === '/api/v1/intent/route').length;
  const clapCallsBefore = calls.filter(item => item.url === '/api/v1/search/alexa').length;
  try {
    const response = await invoke(envelope({
      type: 'IntentRequest',
      intent: {
        name: 'PlayPlaylistIntent',
        confirmationStatus: 'NONE',
        slots: { playlistName: { name: 'playlistName', value: 'best bee.', confirmationStatus: 'NONE' } }
      }
    }));
    assert.equal(response.response.directives[0].type, 'AudioPlayer.Play');
    const playbackCall = calls.filter(item => item.url === '/api/v1/alexa/playback/playlists/playlist-best-b').at(-1);
    assert.ok(playbackCall);
    assert.equal(calls.filter(item => item.url === '/api/v1/intent/route').length, groqCallsBefore);
    assert.equal(calls.filter(item => item.url === '/api/v1/search/alexa').length, clapCallsBefore);
    const diagnostic = calls.filter(item => item.url === '/api/v1/alexa/commands').at(-1).body;
    assert.equal(diagnostic.outcome, 'PLAYLIST_PLAYBACK_STARTED');
    assert.equal(diagnostic.playlistName, 'Best B');
    assert.ok(diagnostic.playlistMatchScore >= 0.72);
  } finally {
    playlistInventory = previousInventory;
    if (previousGroq === undefined) delete process.env.PARSEC_INTENT_EXECUTION_ENABLED;
    else process.env.PARSEC_INTENT_EXECUTION_ENABLED = previousGroq;
    delete process.env.PARSEC_INTENT_INTERNAL_TOKEN;
  }
});

test('PlayPlaylistIntent uses Groq only when local fuzzy matching cannot decide', async () => {
  const previousInventory = playlistInventory;
  const previousPayload = intentRouterPayload;
  const previousEnabled = process.env.PARSEC_INTENT_EXECUTION_ENABLED;
  playlistInventory = [
    { playlistId: 'playlist-best-b', name: 'Best B', entryCount: 3 },
    { playlistId: 'playlist-chill', name: 'Chill', entryCount: 4 }
  ];
  intentRouterPayload = {
    intent: 'PLAY_PLAYLIST', confidence: 0.94,
    parameters: { playlistName: 'Best B' },
    requiresClarification: false, clarificationQuestion: null
  };
  process.env.PARSEC_INTENT_EXECUTION_ENABLED = 'true';
  process.env.PARSEC_INTENT_INTERNAL_TOKEN = 'intent-test-token';
  try {
    const response = await invoke(envelope({
      type: 'IntentRequest',
      intent: {
        name: 'PlayPlaylistIntent',
        confirmationStatus: 'NONE',
        slots: { playlistName: { name: 'playlistName', value: 'best playlist b', confirmationStatus: 'NONE' } }
      }
    }));
    assert.equal(response.response.directives[0].type, 'AudioPlayer.Play');
    const routeCall = calls.filter(item => item.url === '/api/v1/intent/route').at(-1);
    assert.equal(routeCall.body.utterance, 'best playlist b');
    const playbackCall = calls.filter(item => item.url === '/api/v1/alexa/playback/playlists/playlist-best-b').at(-1);
    assert.ok(playbackCall);
    const diagnostic = calls.filter(item => item.url === '/api/v1/alexa/commands').at(-1).body;
    assert.equal(diagnostic.outcome, 'PLAYLIST_PLAYBACK_STARTED');
  } finally {
    playlistInventory = previousInventory;
    intentRouterPayload = previousPayload;
    if (previousEnabled === undefined) delete process.env.PARSEC_INTENT_EXECUTION_ENABLED;
    else process.env.PARSEC_INTENT_EXECUTION_ENABLED = previousEnabled;
    delete process.env.PARSEC_INTENT_INTERNAL_TOKEN;
  }
});

test('PlayPlaylistIntent starts the selected playlist on the requesting Echo', async () => {
  const response = await invoke(envelope({
    type: 'IntentRequest',
    intent: {
      name: 'PlayPlaylistIntent',
      confirmationStatus: 'NONE',
      slots: { playlistName: { name: 'playlistName', value: 'Workout', confirmationStatus: 'NONE' } }
    }
  }));
  assert.equal(response.response.directives[0].type, 'AudioPlayer.Play');
  assert.equal(response.response.directives[0].audioItem.stream.url, 'https://music.example.test/api/v1/stream/playlist-ticket');
  assert.match(response.response.outputSpeech.ssml, /Playlist Workout/);
  const call = calls.find(item => item.url === '/api/v1/alexa/playback/playlists/playlist-1');
  assert.deepEqual(call.body, { deviceId: 'echo-test', alexaSessionId: 'alexa-session-test' });
});

test('AudioPlayer nearly-finished event queues the next Gateway item', async () => {
  const response = await invoke(envelope({
    type: 'AudioPlayer.PlaybackNearlyFinished',
    token: encodedToken,
    offsetInMilliseconds: 178000
  }, false));

  const directive = response.response.directives[0];
  assert.equal(directive.type, 'AudioPlayer.Play');
  assert.equal(directive.playBehavior, 'ENQUEUE');
  assert.equal(directive.audioItem.stream.expectedPreviousToken, encodedToken);
  assert.equal(directive.audioItem.stream.url, 'https://music.example.test/api/v1/stream/ticket-2');

  const eventCall = calls.find(call => call.url === '/api/v1/alexa/playback/sessions/session-123/events');
  assert.equal(eventCall.body.event, 'PlaybackNearlyFinished');
  assert.equal(eventCall.body.playbackToken, 'gateway-token-1');
  assert.equal(eventCall.body.offsetMs, 178000);
});

test('PlaybackFailed for a preloaded item enqueues its replacement without interrupting the playing item', async () => {
  const failedToken = encodePlaybackToken('session-123', 'gateway-token-2');
  const response = await invoke(envelope({
    type: 'AudioPlayer.PlaybackFailed',
    token: failedToken,
    currentPlaybackState: {
      token: encodedToken,
      offsetInMilliseconds: 42000,
      playerActivity: 'PLAYING'
    },
    error: { type: 'MEDIA_ERROR_UNKNOWN', message: 'Preloaded stream failed' }
  }, false));

  const directive = response.response.directives[0];
  assert.equal(directive.type, 'AudioPlayer.Play');
  assert.equal(directive.playBehavior, 'ENQUEUE');
  assert.equal(directive.audioItem.stream.expectedPreviousToken, encodedToken);
  assert.equal(directive.audioItem.stream.url, 'https://music.example.test/api/v1/stream/ticket-2');

  const eventCall = calls.filter(call => call.url === '/api/v1/alexa/playback/sessions/session-123/events').at(-1);
  assert.equal(eventCall.body.event, 'PlaybackFailed');
  assert.equal(eventCall.body.playbackToken, 'gateway-token-2');
});

test('PlaybackFailed for the currently playing item replaces it with the recovery item', async () => {
  const failedToken = encodePlaybackToken('session-123', 'gateway-token-2');
  const response = await invoke(envelope({
    type: 'AudioPlayer.PlaybackFailed',
    token: failedToken,
    currentPlaybackState: {
      token: failedToken,
      offsetInMilliseconds: 42000,
      playerActivity: 'PLAYING'
    },
    error: { type: 'MEDIA_ERROR_UNKNOWN', message: 'Active stream failed' }
  }, false));

  const directive = response.response.directives[0];
  assert.equal(directive.type, 'AudioPlayer.Play');
  assert.equal(directive.playBehavior, 'REPLACE_ALL');
});
test('Pause command resolves the active session by Echo device', async () => {
  const response = await invoke(envelope({
    type: 'IntentRequest',
    intent: { name: 'AMAZON.PauseIntent', confirmationStatus: 'NONE', slots: {} }
  }));

  assert.equal(response.response.directives[0].type, 'AudioPlayer.Stop');
  assert.match(response.response.outputSpeech.ssml, /Pausiert/);
  const activeCall = calls.find(call => call.url === '/api/v1/alexa/playback/sessions/active?deviceId=echo-test');
  assert.equal(activeCall.headers.authorization, 'Bearer integration-test-token');
  const commandCall = calls.find(call => call.url === '/api/v1/alexa/playback/sessions/session-123/commands');
  assert.equal(commandCall.body.expectedVersion, 3);
  assert.equal(commandCall.body.playbackToken, 'gateway-token-2');
});


test('specific track requests never play a semantically related but different track', async () => {
  process.env.PARSEC_INTENT_EXECUTION_ENABLED = 'true';
  process.env.PARSEC_INTENT_INTERNAL_TOKEN = 'intent-test-token';
  const previousPayload = intentRouterPayload;
  intentRouterPayload = {
    intent: 'SEARCH_AND_PLAY', confidence: 0.95,
    parameters: {
      query: 'Panda von Desiigner',
      clapQuery: 'Panda by Desiigner',
      queryType: 'SPECIFIC_TRACK'
    },
    requiresClarification: false, clarificationQuestion: null
  };
  const playbackCallsBefore = calls.filter(call => call.url === '/api/v1/alexa/playback/sessions' && call.method === 'POST').length;
  try {
    const response = await invoke(envelope({
      type: 'IntentRequest',
      intent: {
        name: 'SearchAndPlayIntent',
        confirmationStatus: 'NONE',
        slots: { query: { name: 'query', value: 'dieses eine Lied von Designer mit dem Namen Panda', confirmationStatus: 'NONE' } }
      }
    }));

    assert.match(response.response.outputSpeech.ssml, /keinen passenden Titel oder Künstler gefunden/);
    assert.equal(response.response.directives, undefined);
    const playbackCallsAfter = calls.filter(call => call.url === '/api/v1/alexa/playback/sessions' && call.method === 'POST').length;
    assert.equal(playbackCallsAfter, playbackCallsBefore);
    const searchCall = calls.filter(call => call.url === '/api/v1/search/alexa').at(-1);
    assert.deepEqual(searchCall.body, {
      query: 'Panda von Desiigner',
      semanticQuery: 'Panda by Desiigner'
    });
  } finally {
    intentRouterPayload = previousPayload;
    process.env.PARSEC_INTENT_EXECUTION_ENABLED = 'false';
    delete process.env.PARSEC_INTENT_INTERNAL_TOKEN;
  }
});

test('ambiguous fuzzy track results ask the user instead of starting playback', async () => {
  const previousPayload = intentRouterPayload;
  const previousResults = searchResponseResults;
  intentRouterPayload = {
    intent: 'SEARCH_AND_PLAY', confidence: 0.96,
    parameters: {
      query: 'Panda von Designr', clapQuery: 'Panda by Designr',
      queryType: 'SPECIFIC_TRACK', artist: 'Designr', title: 'Panda'
    },
    requiresClarification: false, clarificationQuestion: null
  };
  searchResponseResults = [
    { trackId: 'track-designer', title: 'Panda', artist: 'Designer' },
    { trackId: 'track-desiigner', title: 'Panda', artist: 'Desiigner' }
  ];
  trackSearchRequiresClarification = true;
  process.env.PARSEC_INTENT_EXECUTION_ENABLED = 'true';
  process.env.PARSEC_INTENT_INTERNAL_TOKEN = 'intent-test-token';
  const playbackCount = calls.filter(call => call.url === '/api/v1/alexa/playback/sessions').length;
  try {
    const response = await invoke(envelope({
      type: 'IntentRequest',
      intent: {
        name: 'SearchAndPlayIntent', confirmationStatus: 'NONE',
        slots: { query: { name: 'query', value: 'Panda von Designr', confirmationStatus: 'NONE' } }
      }
    }));

    assert.equal(response.response.directives, undefined);
    assert.match(response.response.outputSpeech.ssml, /Designer/);
    assert.match(response.response.outputSpeech.ssml, /Desiigner/);
    assert.match(response.response.outputSpeech.ssml, /Welchen meinst du/);
    assert.equal(calls.filter(call => call.url === '/api/v1/alexa/playback/sessions').length, playbackCount);
    const diagnostic = calls.filter(call => call.url === '/api/v1/alexa/commands').at(-1).body;
    assert.equal(diagnostic.outcome, 'CLARIFICATION_REQUIRED');
    assert.equal(diagnostic.search.playbackQueueCount, 0);
  } finally {
    intentRouterPayload = previousPayload;
    searchResponseResults = previousResults;
    trackSearchRequiresClarification = false;
    process.env.PARSEC_INTENT_EXECUTION_ENABLED = 'false';
    delete process.env.PARSEC_INTENT_INTERNAL_TOKEN;
  }
});

test('specific track request plays when title and artist match the request', async () => {
  process.env.PARSEC_INTENT_EXECUTION_ENABLED = 'true';
  process.env.PARSEC_INTENT_INTERNAL_TOKEN = 'intent-test-token';
  const previousPayload = intentRouterPayload;
  intentRouterPayload = {
    intent: 'SEARCH_AND_PLAY', confidence: 0.95,
    parameters: {
      query: 'Panda von Desiigner',
      clapQuery: 'Panda by Desiigner',
      queryType: 'SPECIFIC_TRACK',
      artist: 'Desiigner',
      title: 'Panda'
    },
    requiresClarification: false, clarificationQuestion: null
  };
  searchResponseResults = [{ trackId: 'track-panda', title: 'Panda', artist: 'Desiigner' }];
  try {
    const response = await invoke(envelope({
      type: 'IntentRequest',
      intent: {
        name: 'SearchAndPlayIntent',
        confirmationStatus: 'NONE',
        slots: { query: { name: 'query', value: 'dieses eine Lied von Designer mit dem Namen Panda', confirmationStatus: 'NONE' } }
      }
    }));
    assert.equal(response.response.directives[0].type, 'AudioPlayer.Play');
    assert.match(response.response.outputSpeech.ssml, /Test Song/);
    const searchCall = calls.filter(call => call.url === '/api/v1/search/track').at(-1);
    assert.deepEqual(searchCall.body, {
      artist: 'Desiigner',
      title: 'Panda'
    });
    const diagnostic = calls.filter(call => call.url === '/api/v1/alexa/commands').at(-1).body;
    assert.equal(diagnostic.intentPlan.artist, 'Desiigner');
    assert.equal(diagnostic.intentPlan.title, 'Panda');
  } finally {
    searchResponseResults = [{ trackId: 'track-1', title: 'Test Song', artist: 'Test Artist' }];
    intentRouterPayload = previousPayload;
    process.env.PARSEC_INTENT_EXECUTION_ENABLED = 'false';
    delete process.env.PARSEC_INTENT_INTERNAL_TOKEN;
  }
});


test('artist-only requests search by the canonical artist name and play only that artist', async () => {
  process.env.PARSEC_INTENT_EXECUTION_ENABLED = 'true';
  process.env.PARSEC_INTENT_INTERNAL_TOKEN = 'intent-test-token';
  const previousPayload = intentRouterPayload;
  const previousResults = searchResponseResults;
  intentRouterPayload = {
    intent: 'SEARCH_AND_PLAY', confidence: 0.94,
    parameters: { query: 'von rammstein', clapQuery: 'Rammstein', queryType: 'ARTIST', artist: 'Rammstein' },
    requiresClarification: false, clarificationQuestion: null
  };
  searchResponseResults = [
    { trackId: 'rammstein-1', title: 'Sonne', artist: 'Rammstein' },
    { trackId: 'other-1', title: 'Sonne', artist: 'Other Artist' }
  ];
  try {
    const response = await invoke(envelope({
      type: 'IntentRequest',
      intent: { name: 'SearchAndPlayIntent', confirmationStatus: 'NONE',
        slots: { query: { name: 'query', value: 'von Rammstein', confirmationStatus: 'NONE' } } }
    }));
    assert.equal(response.response.directives[0].type, 'AudioPlayer.Play');
    const searchCall = calls.filter(call => call.url === '/api/v1/search/alexa').at(-1);
    assert.deepEqual(searchCall.body, { query: 'Rammstein' });
    const playbackCall = calls.filter(call => call.url === '/api/v1/alexa/playback/sessions' && call.method === 'POST').at(-1);
    assert.deepEqual(playbackCall.body.tracks, [{ trackId: 'rammstein-1' }]);
  } finally {
    intentRouterPayload = previousPayload;
    searchResponseResults = previousResults;
    process.env.PARSEC_INTENT_EXECUTION_ENABLED = 'false';
    delete process.env.PARSEC_INTENT_INTERNAL_TOKEN;
  }
});


test('NowPlayingIntent stays read-only even when Groq intent execution is enabled', async () => {
  process.env.PARSEC_INTENT_EXECUTION_ENABLED = 'true';
  process.env.PARSEC_INTENT_INTERNAL_TOKEN = 'intent-test-token';
  const routeCountBefore = calls.filter(call => call.url === '/api/v1/intent/route').length;
  const searchCountBefore = calls.filter(call => call.url === '/api/v1/search/alexa').length;
  const playbackStartCountBefore = calls.filter(call =>
    call.url === '/api/v1/alexa/playback/sessions' && call.method === 'POST'
  ).length;

  try {
    const response = await invoke(envelope({
      type: 'IntentRequest',
      intent: {
        name: 'NowPlayingIntent',
        confirmationStatus: 'NONE',
        slots: {}
      }
    }));

    assert.match(response.response.outputSpeech.ssml, /Now Playing Song/);
    assert.match(response.response.outputSpeech.ssml, /Now Playing Artist/);
    assert.equal(response.response.directives, undefined);
    assert.equal(calls.filter(call => call.url === '/api/v1/intent/route').length, routeCountBefore);
    assert.equal(calls.filter(call => call.url === '/api/v1/search/alexa').length, searchCountBefore);
    assert.equal(calls.filter(call =>
      call.url === '/api/v1/alexa/playback/sessions' && call.method === 'POST'
    ).length, playbackStartCountBefore);

    const activeLookup = calls.filter(call =>
      call.url === '/api/v1/alexa/playback/sessions/active?deviceId=echo-test'
    ).at(-1);
    assert.ok(activeLookup, 'status request must read the active playback session');
  } finally {
    process.env.PARSEC_INTENT_EXECUTION_ENABLED = 'false';
    delete process.env.PARSEC_INTENT_INTERNAL_TOKEN;
  }
});

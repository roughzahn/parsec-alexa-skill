'use strict';

const Alexa = require('ask-sdk-core');
const { createParsecClient } = require('./parsec-client');
const { encodePlaybackToken, decodePlaybackToken } = require('./playback-token');


const parsec = createParsecClient();

function requestDiagnostics(handlerInput) {
  return handlerInput.attributesManager.getRequestAttributes();
}

function setCommandOutcome(handlerInput, outcome, details = {}) {
  const attributes = requestDiagnostics(handlerInput);
  attributes.alexaDiagnostics = attributes.alexaDiagnostics || {};
  Object.assign(attributes.alexaDiagnostics, { outcome, ...details });
}

function slotDiagnostics(slots = {}) {
  return Object.fromEntries(Object.entries(slots).map(([name, slot]) => [name, {
    value: slot?.value || null,
    resolutions: (slot?.resolutions?.resolutionsPerAuthority || []).map(authority => ({
      status: authority.status || null,
      values: (authority.values || []).slice(0, 10).map(item => ({
        name: item.value?.name || null,
        id: item.value?.id || null
      }))
    }))
  }]));
}

const AlexaDiagnosticsRequestInterceptor = {
  process(handlerInput) {
    const request = handlerInput.requestEnvelope.request || {};
    const intent = request.intent || {};
    const slots = intent.slots || {};
    const recognizedText = Object.values(slots)
      .map(slot => slot?.value)
      .filter(Boolean)
      .join(' ');
    handlerInput.attributesManager.setRequestAttributes({
      alexaDiagnostics: {
        requestType: request.type || 'Unknown',
        intentName: intent.name || null,
        locale: request.locale || null,
        slots: slotDiagnostics(slots),
        recognizedText: recognizedText || null,
        outcome: 'HANDLED'
      }
    });
  }
};

const AlexaDiagnosticsResponseInterceptor = {
  async process(handlerInput, response) {
    const request = handlerInput.requestEnvelope.request || {};
    if (request.type !== 'LaunchRequest' && request.type !== 'IntentRequest') return;
    const attributes = requestDiagnostics(handlerInput);
    const diagnostic = attributes.alexaDiagnostics || {};
    const speech = response?.outputSpeech?.ssml || response?.outputSpeech?.text || null;
    const event = {
      ...diagnostic,
      timestamp: request.timestamp || new Date().toISOString(),
      responseSpeech: speech,
      responseDirectives: (response?.directives || []).map(item => item.type).filter(Boolean)
    };
    if (diagnostic.recognizedText) {
      const sessionAttributes = handlerInput.attributesManager.getSessionAttributes();
      const history = Array.isArray(sessionAttributes.parsecConversationHistory)
        ? sessionAttributes.parsecConversationHistory : [];
      history.push({ role: 'user', content: diagnostic.recognizedText });
      if (speech) history.push({ role: 'assistant', content: speech });
      sessionAttributes.parsecConversationHistory = history.slice(-8);
      handlerInput.attributesManager.setSessionAttributes(sessionAttributes);
    }
    if (diagnostic.recognizedText && process.env.PARSEC_INTENT_EXECUTION_ENABLED !== 'true'
        && process.env.PARSEC_INTENT_SHADOW_ENABLED === 'true') {
      try {
        if (process.env.PARSEC_INTENT_INTERNAL_TOKEN) {
          event.groqInput = { utterance: diagnostic.recognizedText, history: [] };
        }
        const classification = await parsec.routeIntent(diagnostic.recognizedText);
        if (classification) {
          event.intentShadow = {
            status: classification.requiresClarification || classification.intent === 'UNKNOWN'
              ? 'CLARIFICATION' : 'CLASSIFIED',
            intent: classification.intent || 'UNKNOWN',
            confidence: Number(classification.confidence || 0),
            requiresClarification: Boolean(classification.requiresClarification)
          };
        }
      } catch (error) {
        event.intentShadow = { status: 'UNAVAILABLE' };
        console.warn('Could not classify Alexa intent in shadow mode:', error.message);
      }
    }
    try {
      await parsec.recordAlexaCommand(event);
    } catch (error) {
      console.warn('Could not send Alexa command diagnostics:', error.message);
    }
  }
};

function deviceIdFrom(handlerInput) {
  return handlerInput.requestEnvelope.context?.System?.device?.deviceId || null;
}

function requestOffset(handlerInput) {
  const request = handlerInput.requestEnvelope.request || {};
  return Number(request.offsetInMilliseconds ?? handlerInput.requestEnvelope.context?.AudioPlayer?.offsetInMilliseconds ?? 0);
}

function activePlaybackRef(handlerInput) {
  const envelope = handlerInput.requestEnvelope;
  const request = envelope.request || {};
  const encoded = request.token || envelope.context?.AudioPlayer?.token;
  return decodePlaybackToken(encoded);
}

function playResponse(handlerInput, playback, behavior = 'REPLACE_ALL', expectedPreviousToken) {
  const audioItem = playback && playback.audioItem;
  if (!audioItem || !audioItem.url || !audioItem.token) {
    throw new Error('Gateway response does not contain a playable audio item');
  }

  const encodedToken = encodePlaybackToken(playback.sessionId, audioItem.token);

  return handlerInput.responseBuilder
    .addAudioPlayerPlayDirective(
      behavior,
      audioItem.url,
      encodedToken,
      Number(audioItem.offsetInMilliseconds || 0),
      expectedPreviousToken
    )
    .withShouldEndSession(true)
    .getResponse();
}

function speechResponse(handlerInput, speech, endSession = true) {
  return handlerInput.responseBuilder
    .speak(speech)
    .withShouldEndSession(endSession)
    .getResponse();
}

function groqFailureResponse(handlerInput, error, context) {
  const message = error && error.message ? String(error.message) : 'unknown error';
  const status = Number.isInteger(error?.status) ? error.status : null;
  setCommandOutcome(handlerInput, 'GROQ_INTENT_FAILED', {
    groqError: { message, status, context }
  });
  console.error('Groq intent request failed:', context, message);
  return speechResponse(handlerInput,
    'Der Groq-Aufruf ist fehlgeschlagen. Ich kann deine Musiksuche deshalb nicht ausf\u00fchren.', false);
}

function normalizedMatchTokens(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(/\s+/)
    .filter(token => token && !new Set([
      'a','an','the','by','from','song','track','music','of','and','with',
      'ein','eine','einen','einem','der','die','das','von','mit','zu','zum','zur','lied','titel'
    ]).has(token));
}

function isRequestedMusicMatch(track, query, queryType) {
  if (queryType === 'DISCOVERY') return true;
  const queryTokens = normalizedMatchTokens(query);
  if (queryTokens.length === 0) return false;
  const titleTokens = normalizedMatchTokens(track?.title);
  const artistTokens = normalizedMatchTokens(track?.artist);
  const available = queryType === 'ARTIST'
    ? new Set(artistTokens)
    : new Set([...titleTokens, ...artistTokens]);
  return queryTokens.every(token => available.has(token));
}

async function searchAndPlay(handlerInput, query, semanticQuery = null, queryType = 'DISCOVERY', trackQuery = null) {
  const deviceId = deviceIdFrom(handlerInput);
  if (!deviceId) throw new Error('Alexa did not provide an Echo device ID');

  const actualSemanticQuery = typeof semanticQuery === 'string' && semanticQuery.trim()
    ? semanticQuery.trim() : query;
  const structuredTrackQuery = queryType === 'SPECIFIC_TRACK'
    && trackQuery && typeof trackQuery.artist === 'string' && trackQuery.artist.trim()
    && typeof trackQuery.title === 'string' && trackQuery.title.trim();
  const search = structuredTrackQuery
    ? await parsec.searchTrack(trackQuery.artist.trim(), trackQuery.title.trim())
    : await parsec.search(query, actualSemanticQuery);
  const results = Array.isArray(search?.results) ? search.results : [];
  const candidates = results.filter(item => item && item.trackId);
  if (structuredTrackQuery && search?.requiresClarification) {
    const choices = candidates.slice(0, 2).map(item =>
      [item.title, item.artist ? `von ${item.artist}` : null].filter(Boolean).join(' ')
    );
    const speech = choices.length > 1
      ? `Ich habe mehrere passende Titel gefunden: ${choices.join(' oder ')}. Welchen meinst du?`
      : (search.clarificationQuestion || 'Ich habe mehrere ähnlich passende Titel gefunden. Welchen meinst du?');
    setCommandOutcome(handlerInput, 'CLARIFICATION_REQUIRED', {
      effectiveQuery: query,
      structuredTrackQuery: { artist: trackQuery.artist.trim(), title: trackQuery.title.trim() },
      search: {
        seconds: Number(search?.seconds || 0),
        resultCount: results.length,
        playbackQueueCount: 0,
        results: results.slice(0, 100)
      }
    });
    return handlerInput.responseBuilder
      .speak(speech)
      .reprompt('Bitte nenne den gewünschten Titel.')
      .withShouldEndSession(false)
      .getResponse();
  }
  // Structured track results have already passed independent artist/title fuzzy thresholds in Search.
  const tracks = (structuredTrackQuery
    ? candidates
    : candidates.filter(item => isRequestedMusicMatch(item, query, queryType))).slice(0, 20);
  const noSpecificMatch = candidates.length > 0 && tracks.length === 0 && queryType !== 'DISCOVERY';
  setCommandOutcome(handlerInput, noSpecificMatch ? 'NO_MATCHING_TRACK' : (tracks.length ? 'MATCHES_FOUND' : 'NO_RESULTS'), {
    effectiveQuery: query,
    ...(actualSemanticQuery !== query ? { semanticQuery: actualSemanticQuery } : {}),
    search: {
      seconds: Number(search?.seconds || 0),
      resultCount: results.length,
      playbackQueueCount: tracks.length,
      results: results.slice(0, 100)
    }
  });

  if (tracks.length === 0) {
    return speechResponse(handlerInput, noSpecificMatch
      ? 'Ich habe keinen passenden Titel oder Künstler gefunden. Ich spiele deshalb nichts ab.'
      : 'Ich habe leider nichts Passendes gefunden.', false);
  }

  const playback = await parsec.startPlayback({
    deviceId,
    alexaSessionId: handlerInput.requestEnvelope.session?.sessionId || handlerInput.requestEnvelope.request.requestId,
    startIndex: 0,
    tracks: tracks.map(item => ({ trackId: item.trackId }))
  });

  setCommandOutcome(handlerInput, 'PLAYBACK_STARTED');
  const first = playback.audioItem;
  const title = first?.title || tracks[0].title || 'einen passenden Titel';
  const artist = first?.artist ? ` von ${first.artist}` : '';
  handlerInput.responseBuilder.speak(`Ich spiele ${title}${artist}.`);
  return playResponse(handlerInput, playback);
}

async function startRandomAndPlay(handlerInput) {
  const deviceId = deviceIdFrom(handlerInput);
  if (!deviceId) throw new Error('Alexa did not provide an Echo device ID');

  const playback = await parsec.startRandomPlayback({
    deviceId,
    alexaSessionId: handlerInput.requestEnvelope.session?.sessionId || handlerInput.requestEnvelope.request.requestId
  });
  setCommandOutcome(handlerInput, 'RANDOM_PLAYBACK_STARTED', {
    playbackQueueCount: Number(playback?.queue?.length || playback?.queueSize || 0)
  });
  const first = playback.audioItem;
  const title = first?.title || 'einen zufälligen Titel';
  const artist = first?.artist ? ` von ${first.artist}` : '';
  handlerInput.responseBuilder.speak(`Ich habe etwas für dich ausgewählt: ${title}${artist}.`);
  return playResponse(handlerInput, playback);
}

async function reportNowPlaying(handlerInput) {
  const deviceId = deviceIdFrom(handlerInput);
  if (!deviceId) throw new Error('Alexa did not provide an Echo device ID');

  const current = await parsec.getActivePlaybackSession(deviceId);
  if (!current || !Array.isArray(current.queue) || !current.queue[current.currentIndex]
      || !['PLAYING', 'PENDING', 'PAUSED'].includes(current.state)) {
    setCommandOutcome(handlerInput, 'NOTHING_PLAYING');
    return speechResponse(handlerInput, 'Aktuell wird nichts abgespielt.', false);
  }

  const track = current.queue[current.currentIndex];
  const title = track.title || 'Ein Titel ohne Namen';
  const artist = track.artist ? ` von ${track.artist}` : '';
  setCommandOutcome(handlerInput, 'NOW_PLAYING_REPORTED', {
    playbackState: current.state,
    currentTrackTitle: track.title || null,
    currentTrackArtist: track.artist || null
  });

  if (current.state === 'PAUSED') {
    return speechResponse(handlerInput, `Die Wiedergabe ist pausiert. Zuletzt lief ${title}${artist}.`, false);
  }
  if (current.state === 'PENDING') {
    return speechResponse(handlerInput, `Ich starte gerade ${title}${artist}.`, false);
  }
  return speechResponse(handlerInput, `Aktuell läuft ${title}${artist}.`, false);
}

const NowPlayingIntentHandler = {
  canHandle(handlerInput) {
    return Alexa.getRequestType(handlerInput.requestEnvelope) === 'IntentRequest'
      && Alexa.getIntentName(handlerInput.requestEnvelope) === 'NowPlayingIntent';
  },
  async handle(handlerInput) {
    return reportNowPlaying(handlerInput);
  }
};

const LaunchRequestHandler = {
  canHandle(handlerInput) {
    return Alexa.getRequestType(handlerInput.requestEnvelope) === 'LaunchRequest';
  },
  async handle(handlerInput) {
    return startRandomAndPlay(handlerInput);
  }
};

const SearchAndPlayIntentHandler = {
  canHandle(handlerInput) {
    return Alexa.getRequestType(handlerInput.requestEnvelope) === 'IntentRequest'
      && Alexa.getIntentName(handlerInput.requestEnvelope) === 'SearchAndPlayIntent';
  },
  async handle(handlerInput) {
    const rawQuery = handlerInput.requestEnvelope.request.intent.slots?.query?.value?.trim();
    if (!rawQuery) { setCommandOutcome(handlerInput, 'MISSING_SLOT'); return speechResponse(handlerInput, 'Was möchtest du hören?', false); }
    // Alexa's AMAZON.SearchQuery slot may include conversational filler from the utterance.
    // Keep the diagnostic's recognizedText untouched, but send the actual music query to CLAP.
    const query = rawQuery.replace(/^etwas\s+/i, '').trim();
    if (!query) { setCommandOutcome(handlerInput, 'MISSING_SLOT'); return speechResponse(handlerInput, 'Was möchtest du hören?', false); }

    if (process.env.PARSEC_INTENT_EXECUTION_ENABLED === 'true') {
      try {
        const sessionAttributes = handlerInput.attributesManager.getSessionAttributes();
        const history = Array.isArray(sessionAttributes.parsecConversationHistory)
          ? sessionAttributes.parsecConversationHistory.slice(-8) : [];
        const request = handlerInput.requestEnvelope.request || {};
        if (process.env.PARSEC_INTENT_INTERNAL_TOKEN) {
          setCommandOutcome(handlerInput, 'GROQ_INTENT_REQUESTED', {
            groqInput: { utterance: rawQuery, history: history.slice(-8) }
          });
        }
        const plan = await parsec.routeIntent(
          rawQuery,
          history,
          handlerInput.requestEnvelope.session?.sessionId || request.requestId
        );
        if (!plan) throw new Error('Groq intent router returned no intent plan');
        setCommandOutcome(handlerInput, 'GROQ_INTENT_PLANNED', {
            intentPlan: {
              status: plan.requiresClarification || plan.intent === 'UNKNOWN' ? 'CLARIFICATION' : 'ACCEPTED',
              intent: plan.intent || 'UNKNOWN',
              confidence: Number(plan.confidence || 0),
              ...(typeof plan.parameters?.clapQuery === 'string' && plan.parameters.clapQuery.trim()
                ? { clapQuery: plan.parameters.clapQuery.trim() } : {}),
              ...(typeof plan.parameters?.artist === 'string' && plan.parameters.artist.trim()
                ? { artist: plan.parameters.artist.trim() } : {}),
              ...(typeof plan.parameters?.title === 'string' && plan.parameters.title.trim()
                ? { title: plan.parameters.title.trim() } : {})
            }
          });
          if (plan.requiresClarification || plan.intent === 'UNKNOWN') {
            return speechResponse(handlerInput,
              plan.clarificationQuestion || 'Was m\u00f6chtest du h\u00f6ren?', false);
          }
          if (plan.intent === 'SEARCH_AND_PLAY' && typeof plan.parameters?.query === 'string'
              && plan.parameters.query.trim()) {
            const clapQuery = typeof plan.parameters.clapQuery === 'string'
              ? plan.parameters.clapQuery.trim() : '';
            const queryType = plan.parameters.queryType;
            if (!clapQuery || !['SPECIFIC_TRACK', 'ARTIST', 'DISCOVERY'].includes(queryType)) {
              setCommandOutcome(handlerInput, 'INVALID_INTENT_PLAN', {
                groqError: { message: 'Groq did not provide a valid CLAP query and query type', context: 'SEARCH_AND_PLAY' }
              });
              return speechResponse(handlerInput,
                'Die Musiksuche konnte nicht eindeutig vorbereitet werden. Bitte formuliere deinen Wunsch noch einmal.', false);
            }
            const trackQuery = queryType === 'SPECIFIC_TRACK'
              && typeof plan.parameters.artist === 'string' && plan.parameters.artist.trim()
              && typeof plan.parameters.title === 'string' && plan.parameters.title.trim()
              ? { artist: plan.parameters.artist.trim(), title: plan.parameters.title.trim() } : null;
            const artistQuery = queryType === 'ARTIST'
              && typeof plan.parameters.artist === 'string' && plan.parameters.artist.trim()
              ? plan.parameters.artist.trim() : plan.parameters.query.trim();
            return searchAndPlay(handlerInput,
              queryType === 'ARTIST' ? artistQuery : plan.parameters.query.trim(),
              clapQuery, queryType, trackQuery);
          }
          if (plan.intent === 'PLAY_SIMILAR' && typeof plan.parameters?.query === 'string'
              && plan.parameters.query.trim()) {
            return searchAndPlay(handlerInput, 'Musik \u00e4hnlich wie ' + plan.parameters.query.trim(),
              typeof plan.parameters.clapQuery === 'string' ? plan.parameters.clapQuery.trim() : null);
          }
          if (plan.intent === 'NOW_PLAYING') return reportNowPlaying(handlerInput);
          if (plan.intent === 'PLAY_PLAYLIST') {
            return playPlaylistByName(handlerInput, plan.parameters?.playlistName);
          }
          const playbackCommands = {
            NEXT_TRACK: 'next',
            PAUSE: 'pause',
            RESUME: 'resume',
            STOP: 'stop'
          };
          if (playbackCommands[plan.intent]) {
            return executePlaybackCommand(handlerInput, playbackCommands[plan.intent]);
          }
          return speechResponse(handlerInput,
            'Diesen Wunsch kann ich noch nicht sicher ausf\u00fchren. Was m\u00f6chtest du tun?', false);
      } catch (error) {
        return groqFailureResponse(handlerInput, error, 'SEARCH_AND_PLAY');
      }
    }

    return searchAndPlay(handlerInput, query);
  }
};

const SimilarMusicIntentHandler = {
  canHandle(handlerInput) {
    return Alexa.getRequestType(handlerInput.requestEnvelope) === 'IntentRequest'
      && Alexa.getIntentName(handlerInput.requestEnvelope) === 'SimilarMusicIntent';
  },
  async handle(handlerInput) {
    const reference = handlerInput.requestEnvelope.request.intent.slots?.query?.value?.trim();
    if (!reference) { setCommandOutcome(handlerInput, 'MISSING_SLOT'); return speechResponse(handlerInput, 'Zu welchem Titel oder Künstler soll ich ähnliche Musik finden?', false); }
    const query = `Musik ähnlich wie ${reference}`;
    if (process.env.PARSEC_INTENT_EXECUTION_ENABLED === 'true') {
      try {
        const sessionAttributes = handlerInput.attributesManager.getSessionAttributes();
        const history = Array.isArray(sessionAttributes.parsecConversationHistory)
          ? sessionAttributes.parsecConversationHistory.slice(-8) : [];
        const request = handlerInput.requestEnvelope.request || {};
        const plan = await parsec.routeIntent(query, history,
          handlerInput.requestEnvelope.session?.sessionId || request.requestId);
        if (!plan) throw new Error('Groq intent router returned no intent plan');
        if (plan.requiresClarification || plan.intent === 'UNKNOWN') {
          setCommandOutcome(handlerInput, 'GROQ_INTENT_PLANNED', {
            intentPlan: { status: 'CLARIFICATION', intent: plan.intent || 'UNKNOWN', confidence: Number(plan.confidence || 0) }
          });
          return speechResponse(handlerInput,
              plan.clarificationQuestion || 'Was m\u00f6chtest du h\u00f6ren?', false);
        }
        if (['PLAY_SIMILAR', 'SEARCH_AND_PLAY'].includes(plan.intent)
            && typeof plan.parameters?.query === 'string' && plan.parameters.query.trim()) {
          setCommandOutcome(handlerInput, 'GROQ_INTENT_PLANNED', {
            intentPlan: {
              status: 'ACCEPTED', intent: plan.intent,
              confidence: Number(plan.confidence || 0),
              ...(typeof plan.parameters.clapQuery === 'string' && plan.parameters.clapQuery.trim()
                ? { clapQuery: plan.parameters.clapQuery.trim() } : {})
            }
          });
          return searchAndPlay(handlerInput, plan.parameters.query.trim(),
            typeof plan.parameters.clapQuery === 'string' ? plan.parameters.clapQuery.trim() : null);
        }
      } catch (error) {
        return groqFailureResponse(handlerInput, error, 'SIMILAR_MUSIC');
      }
      return groqFailureResponse(handlerInput,
        new Error('Groq returned an unsupported intent for similar-music search'), 'SIMILAR_MUSIC');
    }
    return searchAndPlay(handlerInput, query);
  }
};

const ListPlaylistsIntentHandler = {
  canHandle(handlerInput) {
    return Alexa.getRequestType(handlerInput.requestEnvelope) === 'IntentRequest'
      && Alexa.getIntentName(handlerInput.requestEnvelope) === 'ListPlaylistsIntent';
  },
  async handle(handlerInput) {
    const playlists = await parsec.listPlaylists();
    if (!Array.isArray(playlists) || playlists.length === 0) {
      return speechResponse(handlerInput, 'Ich habe keine gültigen M3U-Playlists in deiner Musikbibliothek gefunden.', false);
    }
    const names = playlists.slice(0, 10).map(item => item.name).filter(Boolean);
    return speechResponse(handlerInput, `Deine Playlists sind: ${names.join(', ')}.`, false);
  }
};

function normalizePlaylistName(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('de-DE')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

// Gateway inventory entries may expose the playlist filename rather than its display name.
function normalizePlaylistEntryName(value) {
  const filename = String(value || '').trim().replace(/\\.(?:m3u8?|pls|xspf)$/i, '');
  return normalizePlaylistName(filename);
}

function playlistNameSimilarity(left, right) {
  if (left === right) return 1;
  if (!left || !right) return 0;
  const previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 1; i <= left.length; i += 1) {
    let diagonal = previous[0];
    previous[0] = i;
    for (let j = 1; j <= right.length; j += 1) {
      const above = previous[j];
      previous[j] = Math.min(
        previous[j] + 1,
        previous[j - 1] + 1,
        diagonal + (left[i - 1] === right[j - 1] ? 0 : 1)
      );
      diagonal = above;
    }
  }
  return 1 - previous[right.length] / Math.max(left.length, right.length);
}

function resolvePlaylistName(name, playlists) {
  const normalized = normalizePlaylistName(name);
  if (!normalized) return { status: 'missing' };

  const exact = playlists.filter(item => item && normalizePlaylistEntryName(item.name) === normalized);
  if (exact.length === 1) return { status: 'matched', playlist: exact[0], score: 1 };
  if (exact.length > 1) return { status: 'ambiguous', matches: exact };

  const ranked = playlists
    .filter(item => item && typeof item.name === 'string' && item.name.trim())
    .map(playlist => ({
      playlist,
      score: playlistNameSimilarity(normalized, normalizePlaylistEntryName(playlist.name))
    }))
    .sort((left, right) => right.score - left.score);

  const best = ranked[0];
  if (!best || best.score < 0.72) return { status: 'not_found', ranked };
  const secondScore = ranked[1]?.score ?? 0;
  if (best.score - secondScore < 0.08) {
    return { status: 'ambiguous', matches: ranked.filter(item => best.score - item.score < 0.08).map(item => item.playlist) };
  }
  return { status: 'matched', playlist: best.playlist, score: best.score };
}

async function playPlaylistByName(handlerInput, name, allowGroqFallback = true) {
  const requestedName = typeof name === 'string' ? name.trim() : '';
  if (!requestedName) {
    setCommandOutcome(handlerInput, 'PLAYLIST_NAME_MISSING');
    return speechResponse(handlerInput, 'Welche Playlist soll ich abspielen?', false);
  }

  let playlists;
  try {
    playlists = await parsec.listPlaylists();
  } catch (error) {
    setCommandOutcome(handlerInput, 'PLAYLIST_LOOKUP_FAILED', {
      playlistQuery: requestedName,
      playlistError: { message: error.message, status: Number.isInteger(error.status) ? error.status : null }
    });
    console.error('Playlist lookup failed:', error.message);
    return speechResponse(handlerInput, 'Ich kann deine Playlists gerade nicht abrufen.', false);
  }
  if (!Array.isArray(playlists)) {
    setCommandOutcome(handlerInput, 'PLAYLIST_LOOKUP_FAILED', {
      playlistQuery: requestedName,
      playlistError: { message: 'Gateway returned an invalid playlist inventory' }
    });
    return speechResponse(handlerInput, 'Ich kann deine Playlists gerade nicht abrufen.', false);
  }

  const resolution = resolvePlaylistName(requestedName, playlists);
  if (resolution.status !== 'matched' && allowGroqFallback
      && process.env.PARSEC_INTENT_EXECUTION_ENABLED === 'true') {
    try {
      const sessionAttributes = handlerInput.attributesManager.getSessionAttributes();
      const history = Array.isArray(sessionAttributes.parsecConversationHistory)
        ? sessionAttributes.parsecConversationHistory.slice(-8) : [];
      const request = handlerInput.requestEnvelope.request || {};
      if (process.env.PARSEC_INTENT_INTERNAL_TOKEN) {
        setCommandOutcome(handlerInput, 'GROQ_INTENT_REQUESTED', {
          groqInput: { utterance: requestedName, history }
        });
      }
      const plan = await parsec.routeIntent(
        requestedName,
        history,
        handlerInput.requestEnvelope.session?.sessionId || request.requestId
      );
      if (!plan) throw new Error('Groq intent router returned no intent plan');
      setCommandOutcome(handlerInput, 'GROQ_INTENT_PLANNED', {
        intentPlan: {
          status: plan.requiresClarification || plan.intent === 'UNKNOWN' ? 'CLARIFICATION' : 'ACCEPTED',
          intent: plan.intent || 'UNKNOWN',
          confidence: Number(plan.confidence || 0),
          ...(typeof plan.parameters?.playlistName === 'string'
            ? { playlistName: plan.parameters.playlistName } : {})
        }
      });
      if (plan.intent === 'PLAY_PLAYLIST' && typeof plan.parameters?.playlistName === 'string'
          && plan.parameters.playlistName.trim()) {
        return playPlaylistByName(handlerInput, plan.parameters.playlistName, false);
      }
      setCommandOutcome(handlerInput, 'PLAYLIST_NOT_RESOLVED', { playlistQuery: requestedName });
      return speechResponse(handlerInput,
        plan.clarificationQuestion || `Ich finde keine passende Playlist namens ${requestedName}.`, false);
    } catch (error) {
      return groqFailureResponse(handlerInput, error, 'PLAY_PLAYLIST');
    }
  }

  if (resolution.status !== 'matched') {
    const ambiguous = resolution.status === 'ambiguous';
    setCommandOutcome(handlerInput, ambiguous ? 'PLAYLIST_CLARIFICATION_REQUIRED' : 'PLAYLIST_NOT_FOUND', {
      playlistQuery: requestedName,
      playlistMatchCount: resolution.matches?.length || 0,
      ...(resolution.ranked?.length ? {
        playlistCandidates: resolution.ranked.slice(0, 3).map(item => ({
          name: item.playlist.name, score: Number(item.score.toFixed(3))
        }))
      } : {})
    });
    return speechResponse(handlerInput, ambiguous
      ? 'Ich habe mehrere ähnlich passende Playlists gefunden. Bitte nenne den vollständigen Namen.'
      : `Ich finde keine Playlist namens ${requestedName}.`, false);
  }

  const deviceId = deviceIdFrom(handlerInput);
  if (!deviceId) throw new Error('Alexa did not provide an Echo device ID');
  const playlist = resolution.playlist;
  try {
    const playback = await parsec.startPlaylist(playlist.playlistId, {
      deviceId,
      alexaSessionId: handlerInput.requestEnvelope.session?.sessionId || handlerInput.requestEnvelope.request.requestId
    });
    setCommandOutcome(handlerInput, 'PLAYLIST_PLAYBACK_STARTED', {
      playlistQuery: requestedName,
      playlistName: playlist.name,
      playlistMatchScore: Number(resolution.score.toFixed(3))
    });
    handlerInput.responseBuilder.speak(`Ich spiele die Playlist ${playlist.name}.`);
    return playResponse(handlerInput, playback);
  } catch (error) {
    setCommandOutcome(handlerInput, 'PLAYLIST_PLAYBACK_FAILED', {
      playlistQuery: requestedName,
      playlistName: playlist.name,
      playlistError: { message: error.message, status: Number.isInteger(error.status) ? error.status : null }
    });
    console.error('Playlist playback failed:', error.message);
    return speechResponse(handlerInput, `Die Playlist ${playlist.name} konnte nicht gestartet werden.`, false);
  }
}

const PlayPlaylistIntentHandler = {
  canHandle(handlerInput) {
    return Alexa.getRequestType(handlerInput.requestEnvelope) === 'IntentRequest'
      && Alexa.getIntentName(handlerInput.requestEnvelope) === 'PlayPlaylistIntent';
  },
  async handle(handlerInput) {
    const name = handlerInput.requestEnvelope.request.intent.slots?.playlistName?.value;
    return playPlaylistByName(handlerInput, name);
  }
};

const AudioPlayerEventHandler = {
  canHandle(handlerInput) {
    return Alexa.getRequestType(handlerInput.requestEnvelope)?.startsWith('AudioPlayer.') === true;
  },
  async handle(handlerInput) {
    const envelope = handlerInput.requestEnvelope;
    const request = envelope.request;
    const reference = activePlaybackRef(handlerInput);
    if (!reference) {
      return handlerInput.responseBuilder.withShouldEndSession(true).getResponse();
    }

    const deviceId = deviceIdFrom(handlerInput);
    if (!deviceId) return handlerInput.responseBuilder.withShouldEndSession(true).getResponse();

    const event = request.type.replace('AudioPlayer.', '');
    const result = await parsec.sendPlaybackEvent(reference.sessionId, {
      deviceId,
      event,
      playbackToken: reference.playbackToken,
      offsetMs: requestOffset(handlerInput)
    });

    if (result?.nextItem?.audioItem) {
      const currentPlaybackState = request.currentPlaybackState || {};
      const failedPreloadedItem = event === 'PlaybackFailed'
        && currentPlaybackState.playerActivity === 'PLAYING'
        && typeof currentPlaybackState.token === 'string'
        && currentPlaybackState.token.length > 0
        && currentPlaybackState.token !== request.token;

      if (event === 'PlaybackFailed') {
        console.warn('[Alexa PlaybackFailed]', JSON.stringify({
          failedToken: request.token || null,
          currentToken: currentPlaybackState.token || null,
          playerActivity: currentPlaybackState.playerActivity || null,
          errorType: request.error?.type || null,
          errorMessage: request.error?.message || null,
          recovery: failedPreloadedItem ? 'ENQUEUE_AFTER_CURRENT' : 'REPLACE_ALL'
        }));
      }

      const behavior = event === 'PlaybackNearlyFinished' || failedPreloadedItem ? 'ENQUEUE' : 'REPLACE_ALL';
      const expectedPreviousToken = behavior === 'ENQUEUE'
        ? (failedPreloadedItem ? currentPlaybackState.token : request.token)
        : undefined;
      return playResponse(handlerInput, result.nextItem, behavior, expectedPreviousToken);
    }
    return handlerInput.responseBuilder.withShouldEndSession(true).getResponse();
  }
};

async function executePlaybackCommand(handlerInput, command) {
  const deviceId = deviceIdFrom(handlerInput);
  if (!deviceId) throw new Error('Alexa did not provide an Echo device ID');

  // AudioPlayer requests can outlive an Alexa skill session. Resolve the current
  // resumable session by Echo device instead of relying on session attributes.
  const current = await parsec.getActivePlaybackSession(deviceId);
  if (!current) {
    const message = command === 'stop' ? 'Es läuft gerade keine Parsec-Wiedergabe.' : 'Ich finde gerade keine aktive Parsec-Wiedergabe.';
    return speechResponse(handlerInput, message, false);
  }

  const result = await parsec.sendPlaybackCommand(current.sessionId, {
    deviceId,
    command,
    expectedVersion: current.version,
    playbackToken: current.playbackToken,
    offsetMs: requestOffset(handlerInput)
  });

  if (result?.audioItem) {
    return playResponse(handlerInput, result, 'REPLACE_ALL');
  }

  if (command === 'pause' || command === 'stop') {
    const message = command === 'pause' ? 'Pausiert.' : 'Parsec-Wiedergabe gestoppt.';
    return handlerInput.responseBuilder
      .speak(message)
      .addAudioPlayerStopDirective()
      .withShouldEndSession(true)
      .getResponse();
  }

  return speechResponse(handlerInput, 'Der Wiedergabebefehl wurde ausgeführt.');
}

const PlaybackCommandIntentHandler = {
  canHandle(handlerInput) {
    if (Alexa.getRequestType(handlerInput.requestEnvelope) !== 'IntentRequest') return false;
    return [
      'AMAZON.PauseIntent',
      'AMAZON.ResumeIntent',
      'AMAZON.NextIntent',
      'AMAZON.PreviousIntent',
      'AMAZON.StopIntent',
      'AMAZON.CancelIntent'
    ].includes(Alexa.getIntentName(handlerInput.requestEnvelope));
  },
  async handle(handlerInput) {
    const intent = Alexa.getIntentName(handlerInput.requestEnvelope);
    const command = {
      'AMAZON.PauseIntent': 'pause',
      'AMAZON.ResumeIntent': 'resume',
      'AMAZON.NextIntent': 'next',
      'AMAZON.PreviousIntent': 'previous',
      'AMAZON.StopIntent': 'stop',
      'AMAZON.CancelIntent': 'stop'
    }[intent];
    return executePlaybackCommand(handlerInput, command);
  }
};

const HelpIntentHandler = {
  canHandle(handlerInput) {
    return Alexa.getRequestType(handlerInput.requestEnvelope) === 'IntentRequest'
      && Alexa.getIntentName(handlerInput.requestEnvelope) === 'AMAZON.HelpIntent';
  },
  handle(handlerInput) {
    return speechResponse(handlerInput,
      'Du kannst zum Beispiel sagen: Spiel mir kraftvollen Metal, finde entspannte elektronische Musik oder spiel Songs wie Daft Punk.', false);
  }
};

const FallbackIntentHandler = {
  canHandle(handlerInput) {
    return Alexa.getRequestType(handlerInput.requestEnvelope) === 'IntentRequest'
      && Alexa.getIntentName(handlerInput.requestEnvelope) === 'AMAZON.FallbackIntent';
  },
  handle(handlerInput) {
    return speechResponse(handlerInput, 'Das habe ich nicht verstanden. Sag mir einfach, welche Musik du hören möchtest.', false);
  }
};

const SessionEndedRequestHandler = {
  canHandle(handlerInput) {
    return Alexa.getRequestType(handlerInput.requestEnvelope) === 'SessionEndedRequest';
  },
  handle(handlerInput) {
    return handlerInput.responseBuilder.getResponse();
  }
};

const ErrorHandler = {
  canHandle() {
    return true;
  },
  handle(handlerInput, error) {
    setCommandOutcome(handlerInput, 'ERROR', { error: error && error.message ? error.message : 'unknown error' });
    console.error('Parsec Alexa request failed:', error && error.message ? error.message : 'unknown error');
    if (Alexa.getRequestType(handlerInput.requestEnvelope)?.startsWith('AudioPlayer.') === true) {
      return handlerInput.responseBuilder.withShouldEndSession(true).getResponse();
    }
    return speechResponse(handlerInput, 'Bei Parsec ist gerade ein Fehler aufgetreten. Bitte versuche es noch einmal.');
  }
};

const builder = Alexa.SkillBuilders.custom()
  .addRequestInterceptors(AlexaDiagnosticsRequestInterceptor)
  .addResponseInterceptors(AlexaDiagnosticsResponseInterceptor)
  .addRequestHandlers(
    LaunchRequestHandler,
    SearchAndPlayIntentHandler,
    NowPlayingIntentHandler,
    SimilarMusicIntentHandler,
    ListPlaylistsIntentHandler,
    PlayPlaylistIntentHandler,
    AudioPlayerEventHandler,
    PlaybackCommandIntentHandler,
    HelpIntentHandler,
    FallbackIntentHandler,
    SessionEndedRequestHandler
  )
  .addErrorHandlers(ErrorHandler);

if (process.env.ALEXA_SKILL_ID) {
  builder.withSkillId(process.env.ALEXA_SKILL_ID);
}

exports.handler = builder.lambda();

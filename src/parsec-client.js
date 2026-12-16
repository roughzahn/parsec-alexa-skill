'use strict';

const DEFAULT_GATEWAY_URL = 'https://vmd147195.contaboserver.net';

function createParsecClient(options = {}) {
  const baseUrl = (options.baseUrl || process.env.PARSEC_GATEWAY_BASE_URL || DEFAULT_GATEWAY_URL).replace(/\/+$/, '');
  const token = options.token || process.env.PARSEC_ALEXA_INTERNAL_TOKEN || '';
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const timeoutMs = options.timeoutMs || 6000;

  if (typeof fetchImpl !== 'function') {
    throw new Error('This Node.js runtime does not provide fetch');
  }

  async function request(path, requestOptions = {}) {
    const method = requestOptions.method || 'GET';
    const headers = { Accept: 'application/json' };

    if (requestOptions.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    if (requestOptions.auth) {
      const authToken = requestOptions.authToken || token;
      if (!authToken) throw new Error('Parsec integration token is not configured');
      headers.Authorization = 'Bearer ' + authToken;
    }

    const startedAt = Date.now();
    let status = null;
    let failure = null;

    try {
      const response = await fetchImpl(baseUrl + path, {
        method,
        headers,
        body: requestOptions.body === undefined ? undefined : JSON.stringify(requestOptions.body),
        signal: AbortSignal.timeout(requestOptions.timeoutMs || timeoutMs)
      });
      status = response.status;

      const text = await response.text();
      let payload = null;
      if (text) {
        try {
          payload = JSON.parse(text);
        } catch {
          payload = { message: text.slice(0, 300) };
        }
      }

      if (!response.ok) {
        const message = payload && (payload.message || payload.error);
        const error = new Error('Parsec Gateway returned HTTP ' + response.status + (message ? ': ' + message : ''));
        error.status = response.status;
        throw error;
      }

      return payload;
    } catch (error) {
      failure = error;
      throw error;
    } finally {
      // Log timings without query text, request bodies, credentials, or query-string values.
      const safePath = path.split('?')[0]
        .replace(/\/playback\/sessions\/[^/]+/g, '/playback/sessions/:id')
        .replace(/\/playlists\/[^/]+/g, '/playlists/:id');
      const detail = failure
        ? ' error=' + String(failure.name || 'Error') + ': ' + String(failure.message || 'unknown').replace(/[\r\n"]/g, ' ')
        : '';
      console.info('[Parsec HTTP] ' + method + ' ' + safePath + ' durationMs=' + (Date.now() - startedAt) + ' status=' + (status ?? 'ERR') + detail);
    }
  }

  return {
    search(query, semanticQuery = null) {
      const body = { query };
      if (typeof semanticQuery === 'string' && semanticQuery.trim() && semanticQuery.trim() !== query) {
        body.semanticQuery = semanticQuery.trim();
      }
      return request('/api/v1/search/alexa', { method: 'POST', auth: true, body });
    },

    searchTrack(artist, title) {
      return request('/api/v1/search/track', {
        method: 'POST', auth: true, body: { artist, title }
      });
    },

    recordAlexaCommand(event) {
      return request('/api/v1/alexa/commands', {
        method: 'POST', auth: true, body: event, timeoutMs: 1200
      });
    },

    routeIntent(utterance, history = [], conversationId = null) {
      const intentToken = process.env.PARSEC_INTENT_INTERNAL_TOKEN || '';
      if (!intentToken) throw new Error('PARSEC_INTENT_INTERNAL_TOKEN is not configured');
      return request('/api/v1/intent/route', {
        method: 'POST',
        auth: true,
        authToken: intentToken,
        body: {
          utterance,
          ...(conversationId ? { conversationId } : {}),
          ...(Array.isArray(history) && history.length ? { history: history.slice(-8) } : {})
        },
        timeoutMs: process.env.PARSEC_INTENT_EXECUTION_ENABLED === 'true' ? 3000 : 1200
      });
    },

    startRandomPlayback(payload) {
      return request('/api/v1/alexa/playback/random', {
        method: 'POST', auth: true, body: payload
      });
    },

    startPlayback(payload) {
      return request('/api/v1/alexa/playback/sessions', {
        method: 'POST',
        auth: true,
        body: payload
      });
    },

    startPlaylist(playlistId, payload) {
      return request('/api/v1/alexa/playback/playlists/' + encodeURIComponent(playlistId), {
        method: 'POST',
        auth: true,
        body: payload
      });
    },

    getPlaybackSession(sessionId, deviceId) {
      const query = new URLSearchParams({ deviceId });
      return request('/api/v1/alexa/playback/sessions/' + encodeURIComponent(sessionId) + '?' + query, {
        auth: true
      });
    },

    async getActivePlaybackSession(deviceId) {
      const query = new URLSearchParams({ deviceId });
      try {
        return await request('/api/v1/alexa/playback/sessions/active?' + query, { auth: true });
      } catch (error) {
        if (error.status === 404) return null;
        throw error;
      }
    },

    sendPlaybackCommand(sessionId, payload) {
      return request('/api/v1/alexa/playback/sessions/' + encodeURIComponent(sessionId) + '/commands', {
        method: 'POST',
        auth: true,
        body: payload
      });
    },

    sendPlaybackEvent(sessionId, payload) {
      return request('/api/v1/alexa/playback/sessions/' + encodeURIComponent(sessionId) + '/events', {
        method: 'POST',
        auth: true,
        body: payload
      });
    },

    listPlaylists() {
      return request('/api/v1/playlists', { auth: true });
    },

    createPlaylist(name) {
      return request('/api/v1/playlists', { method: 'POST', auth: true, body: { name } });
    },

    addPlaylistEntries(playlistId, trackIds) {
      return request('/api/v1/playlists/' + encodeURIComponent(playlistId) + '/entries', {
        method: 'POST',
        auth: true,
        body: { entries: trackIds.map(trackId => ({ trackId })) }
      });
    }
  };
}

module.exports = { createParsecClient };

'use strict';

const PREFIX = 'p1';

function encodePlaybackToken(sessionId, playbackToken) {
  if (!sessionId || !playbackToken) {
    throw new Error('Both sessionId and playbackToken are required');
  }

  const payload = Buffer.from(JSON.stringify({ sessionId, playbackToken }), 'utf8').toString('base64url');
  return `${PREFIX}.${payload}`;
}

function decodePlaybackToken(token) {
  if (typeof token !== 'string') return null;
  const [prefix, payload, extra] = token.split('.');
  if (prefix !== PREFIX || !payload || extra !== undefined) return null;

  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!decoded || typeof decoded.sessionId !== 'string' || typeof decoded.playbackToken !== 'string') {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

module.exports = { encodePlaybackToken, decodePlaybackToken };

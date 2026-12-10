# Alexa intent routing

Alexa can send recognized free-text slot content to the Gateway intent router. Shadow mode observes classifications without changing behavior; active mode lets a validated Groq plan select among Parsec's existing music and playback actions.

## Configure the Gateway first

Configure the Gateway provider and its dedicated internal token as described in the [Gateway intent API guide](https://github.com/roughzahn/parsec-media-gateway/blob/main/docs/intent-routing-api.md).

Configure these Lambda environment variables only after the Gateway is ready:

| Variable | Purpose |
| --- | --- |
| `PARSEC_INTENT_INTERNAL_TOKEN` | Dedicated bearer token matching Gateway's `PARSEC_INTENT_INTERNAL_TOKEN`. |
| `PARSEC_INTENT_SHADOW_ENABLED` | Set to `true` for classification-only diagnostics. |
| `PARSEC_INTENT_EXECUTION_ENABLED` | Set to `true` to activate validated Groq planning for free-text music search. |

The skill uses `PARSEC_GATEWAY_BASE_URL` to reach the Gateway. The Alexa integration token and intent-router token are separate credentials. Active mode takes precedence over shadow mode; it does not make a duplicate model request.

## Active behavior

- Alexa still supplies the recognized text through its `AMAZON.SearchQuery` slot; Alexa does not expose a general raw transcript to this Lambda.
- The skill sends the utterance, Alexa session ID, and up to the latest eight conversation turns to the Gateway.
- `SEARCH_AND_PLAY` uses Groq's validated `parameters.query` as the effective Parsec search query.
- `PLAY_SIMILAR` uses the validated query as a similarity-search prompt.
- `PLAY_PLAYLIST` resolves the validated playlist name against the user's actual Parsec playlists before playback.
- `NOW_PLAYING`, `NEXT_TRACK`, `PAUSE`, `RESUME`, and `STOP` dispatch to the same existing playback functions used by the dedicated Alexa intents.
- `UNKNOWN` or any clarification response is spoken back to the user. No music search or playback is started.
- Dedicated Alexa intents and transport controls continue to work as before.
- If the intent service is unavailable, the skill falls back to the existing Alexa free-text search path.
- The active model request has a 3-second client timeout. The shadow-only request retains its shorter 1.2-second timeout.

## Safety

- Only recognized slot text is sent; no audio or raw transcript is uploaded.
- The Gateway validates intent names and parameter allowlists before returning a plan.
- The Alexa skill dispatches only the eight explicit Gateway intents to existing Parsec functions. Playlist names are resolved against the real playlist list; no model-supplied IDs or URLs are accepted.
- Model output never supplies URLs, credentials, code, or arbitrary actions.
- The plan's parameter values are not copied into command diagnostics.
- No production Lambda configuration is changed by a code deployment; enable active mode explicitly after verifying the Gateway is configured.

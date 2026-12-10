# Alexa intent routing

Alexa can send recognized free-text slot content to the Gateway intent router. Shadow mode observes classifications without changing behavior; active mode lets a validated Groq plan refine a free-text music search.

## Configure the Gateway first

Configure the Gateway provider and its dedicated internal token as described in the [Gateway intent API guide](https://github.com/roughzahn/parsec-media-gateway/blob/main/docs/intent-routing-api.md).

Configure these Lambda environment variables only after the Gateway is ready:

| Variable | Purpose |
| --- | --- |
| `PARSEC_INTENT_INTERNAL_TOKEN` | Dedicated bearer token matching Gateway's `PARSEC_INTENT_INTERNAL_TOKEN`. |
| `PARSEC_INTENT_SHADOW_ENABLED` | Set to `true` for classification-only diagnostics. |
| `PARSEC_INTENT_EXECUTION_ENABLED` | Set to `true` to activate validated Groq planning for free-text music search. |

The skill uses `PARSEC_GATEWAY_BASE_URL` to reach the Gateway. The Alexa integration token and intent-router token are separate credentials. Active mode takes precedence over shadow mode; it does not make a duplicate model request.

## Active behavior (initial rollout)

- Alexa still supplies the recognized text through its `AMAZON.SearchQuery` slot; Alexa does not expose a general raw transcript to this Lambda.
- The skill sends the utterance, Alexa session ID, and up to the latest eight conversation turns to the Gateway.
- `SEARCH_AND_PLAY` uses Groq's validated `parameters.query` as the effective Parsec search query.
- `PLAY_SIMILAR` uses the validated query as a similarity-search prompt.
- `UNKNOWN` or any clarification response is spoken back to the user. No music search or playback is started.
- Other action types are not executed through this free-text path yet; the skill asks the user to reformulate. Existing dedicated Alexa intents and transport controls continue to work as before.
- If the intent service is unavailable, the skill falls back to the existing Alexa free-text search path.
- The active model request has a 3-second client timeout. The shadow-only request retains its shorter 1.2-second timeout.

## Safety

- Only recognized slot text is sent; no audio or raw transcript is uploaded.
- The Gateway validates intent names and parameter allowlists before returning a plan.
- The Alexa skill accepts only search and similar-music plans in this initial rollout.
- Model output never supplies URLs, credentials, code, or arbitrary actions.
- The plan's parameter values are not copied into command diagnostics.
- No production Lambda configuration is changed by a code deployment; enable active mode explicitly after verifying the Gateway is configured.

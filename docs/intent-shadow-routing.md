# Alexa intent shadow routing

Alexa can optionally send recognized free-text slot content to the Gateway intent router for classification while the existing Alexa handler continues to perform the actual command.

## Enable only after Gateway configuration

Configure the Gateway intent provider and its dedicated internal token as described in [the Gateway intent API guide](https://github.com/roughzahn/parsec-media-gateway/blob/main/docs/intent-routing-api.md).

Then set these Lambda environment variables:

| Variable | Purpose |
| --- | --- |
| `PARSEC_INTENT_SHADOW_ENABLED` | Set to `true` to enable shadow classification. Defaults to off. |
| `PARSEC_INTENT_INTERNAL_TOKEN` | Dedicated bearer token matching Gateway's `PARSEC_INTENT_INTERNAL_TOKEN`. |

The skill uses the existing `PARSEC_GATEWAY_BASE_URL` to reach the Gateway. The Alexa integration token and intent-router token are separate credentials.

## Behavior and safety

- Only recognized slot text is sent. Alexa does not expose a general raw transcript to this handler; requests without recognized slot text are skipped.
- The router receives the utterance only; this initial adapter does not yet send conversation history.
- The response is recorded as safe classification metadata in Alexa command diagnostics. Model parameters and credentials are not copied into diagnostics.
- The shadow request has a 1.2-second timeout. Router errors are recorded as `UNAVAILABLE` and never replace or interrupt the existing Alexa response.
- Classification never triggers search, playback, pause, skip, or any other action. Existing handlers remain authoritative.
- Do not enable the Lambda flag until the Gateway provider is enabled and both services have the matching dedicated token.

# Parsec Alexa Skill

German Alexa Custom Skill for searching and playing music from a self-hosted Parsec installation.

## Architecture

- Alexa Custom Skill (de-DE) handles speech and AudioPlayer events.
- AWS Lambda runs the thin adapter in the AWS Ireland region (`eu-west-1`).
- The Parsec Gateway remains the source of truth for search results, playlists, queue order and playback sessions.
- Echo devices fetch short-lived HTTPS stream-ticket URLs directly from the Gateway. Lambda never proxies audio bytes.
- CLAP search receives the original German query. No translation model or additional always-on service is introduced.

## Local development

Requirements: Node.js 22+ and npm.

```powershell
npm ci
npm test
```

The Lambda reads these environment variables:

- `PARSEC_GATEWAY_BASE_URL`: public HTTPS Gateway origin. The production default is versioned in `template.yaml` and `src/parsec-client.js`.
- `PARSEC_ALEXA_INTERNAL_TOKEN`: dedicated long random bearer token matching the Gateway's `PARSEC_ALEXA_INTERNAL_TOKEN`. Supplied to production Lambda from the GitHub `prod` Environment Secret.
- `PARSEC_INTENT_INTERNAL_TOKEN`: separate bearer token matching the Gateway's `PARSEC_INTENT_INTERNAL_TOKEN`. Supplied to production Lambda from its own GitHub `prod` Environment Secret.
- `ALEXA_SKILL_ID`: Alexa skill ID, supplied as a non-secret GitHub `prod` Environment Variable and passed to SAM.

Do not commit integration tokens or AWS credentials.

## AWS deployment

The SAM template deploys one small Lambda function in `eu-west-1` with 256 MB memory. It does not create an API Gateway, NAT gateway, database or always-on compute service.

The manual `Deploy Lambda` GitHub Actions workflow is bound to the GitHub Environment `prod`. It publishes the `de-DE` interaction model to the Alexa **development** stage and waits for Amazon's model build to succeed before deploying Lambda. The interaction model is managed from `skill-package/interactionModels/custom/de-DE.json`; no separate Developer Console build is required for development testing.

Configure these settings in the `prod` Environment:

**Variables (non-secret):**

- `ALEXA_SKILL_ID`: the skill ID already used by the Lambda deployment.
- `ALEXA_LWA_CLIENT_ID`: Login with Amazon security profile client ID. A client ID is not a secret.

**Secrets:**

- `ALEXA_LWA_CLIENT_SECRET`: the matching client secret.
- `ALEXA_LWA_REFRESH_TOKEN`: a refresh token authorized for Alexa Skill Management API access.
- `PARSEC_ALEXA_INTERNAL_TOKEN`: dedicated Alexa integration token; it must exactly match the Gateway's `PARSEC_ALEXA_INTERNAL_TOKEN`.
- `PARSEC_INTENT_INTERNAL_TOKEN`: separate intent-routing token; it must exactly match the Gateway's `PARSEC_INTENT_INTERNAL_TOKEN`.

The refresh token can be generated with ASK CLI's `ask util generate-lwa-tokens` command. AWS deployment uses GitHub OIDC with the existing `ParsecAlexaGitHubDeployRole`; do not add static AWS access-key secrets.

Before deployment:

1. Create or finish the private Alexa Custom Skill in the Alexa Developer Console.
2. Enable the Audio Player interface.
3. Set the skill endpoint to the Lambda ARN produced by SAM.
4. Configure `PARSEC_ALEXA_INTERNAL_TOKEN` and `PARSEC_INTENT_INTERNAL_TOKEN` on the Parsec Gateway, each matching its dedicated GitHub `prod` Environment Secret.
5. Run the manual workflow only after the `prod` Environment variables and secrets are present and production deployment is explicitly approved.

The skill manifest template is in `skill-package/skill.json.template`. Replace the placeholder Lambda account ID before importing it. The de-DE interaction model is in `skill-package/interactionModels/custom/de-DE.json`.

Deploy with AWS SAM only after valid AWS credentials are configured:

```powershell
sam build
sam deploy --guided
```

## Initial vertical slice

- German free-text music search.
- Similar-music requests are phrased in German and sent directly to the existing CLAP search without translation.
- Start a device-isolated playback session from the first search results.
- Start a randomized queue from the full library when the skill is opened without a music query.
- Report the currently playing title and artist without changing the playback queue.
- Alexa AudioPlayer events advance the Gateway queue.
- Pause, resume, next, previous and stop commands.
- List and play named Parsec playlists by voice.
- German help and fallback responses.

Playlists are imported read-only from M3U files in the music library. Create, rename, reorder and remove playlists manually at file level; Alexa cannot modify them.

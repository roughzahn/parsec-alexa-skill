'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const workflow = fs.readFileSync('.github/workflows/deploy-lambda.yml', 'utf8');
const template = fs.readFileSync('template.yaml', 'utf8');
const client = fs.readFileSync('src/parsec-client.js', 'utf8');
const readme = fs.readFileSync('README.md', 'utf8');

test('production Alexa deployment uses only the prod Environment for credentials and variables', () => {
  assert.match(workflow, /^    environment: prod$/m);
  for (const name of ['ALEXA_LWA_CLIENT_SECRET', 'ALEXA_LWA_REFRESH_TOKEN', 'PARSEC_ALEXA_INTERNAL_TOKEN', 'PARSEC_INTENT_INTERNAL_TOKEN']) {
    assert.ok(workflow.includes('${{ secrets.' + name + ' }}'), 'Missing Environment secret: ' + name);
  }
  for (const name of ['ALEXA_LWA_CLIENT_ID', 'ALEXA_SKILL_ID', 'PARSEC_GATEWAY_BASE_URL']) {
    assert.ok(workflow.includes('${{ vars.' + name + ' }}'), 'Missing non-secret Environment variable: ' + name);
  }
  assert.doesNotMatch(workflow, /secrets\.ALEXA_CLIENT_ID|secrets\.ALEXA_CLIENT_SECRET|secrets\.ALEXA_REFRESH_TOKEN/);
  assert.match(workflow, /configure-aws-credentials@v6/);
  assert.match(workflow, /id-token: write/);
});

test('Gateway URL remains versioned and the Lambda token remains a NoEcho SAM parameter', () => {
  assert.match(template, /Default: https:\/\/vmd147195\.contaboserver\.net/);
  assert.match(template, /Runtime: nodejs24\.x/);
  assert.match(workflow, /node-version: 24/);
  assert.match(template, /ParsecAlexaInternalToken:\s*\n\s*Type: String\s*\n\s*NoEcho: true/);
  assert.match(template, /ParsecIntentInternalToken:\s*\n\s*Type: String\s*\n\s*NoEcho: true/);
  assert.match(client, /DEFAULT_GATEWAY_URL = 'https:\/\/vmd147195\.contaboserver\.net'/);
  assert.match(readme, /GitHub Environment `prod`/);
});

test('production Lambda enables Groq intent execution and passes the intent token', () => {
  assert.ok(template.includes("PARSEC_INTENT_EXECUTION_ENABLED: 'true'"));
  assert.match(template, /PARSEC_INTENT_INTERNAL_TOKEN:\s*!Ref ParsecIntentInternalToken/);
  assert.match(workflow, /ParsecIntentInternalToken=\$\{PARSEC_INTENT_INTERNAL_TOKEN\}/);
  assert.match(client, /process\.env\.PARSEC_INTENT_INTERNAL_TOKEN/);
});

test('production deploy verifies a real Groq-backed intent route after Lambda deployment', () => {
  assert.match(workflow, /name: Verify production Groq intent routing/);
  assert.match(workflow, /PARSEC_INTENT_INTERNAL_TOKEN: \$\{\{ secrets\.PARSEC_INTENT_INTERNAL_TOKEN \}\}/);
  assert.match(workflow, /\/api\/v1\/intent\/route/);
  assert.match(workflow, /\.intent \| type == "string" and length > 0/);
  assert.match(workflow, /\.requiresClarification \| type == "boolean"/);
  assert.match(workflow, /\.confidence \| type == "number" and \. >= 0 and \. <= 1/);

  assert.ok(workflow.includes('/api/v1/intent/route")"'), 'Health-check command substitution must close both the URL and outer shell quote.');
});

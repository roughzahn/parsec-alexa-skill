'use strict';

const fs = require('node:fs/promises');

const SKILL_ID = process.env.ALEXA_SKILL_ID;
const CLIENT_ID = process.env.ALEXA_LWA_CLIENT_ID;
const CLIENT_SECRET = process.env.ALEXA_LWA_CLIENT_SECRET;
const REFRESH_TOKEN = process.env.ALEXA_LWA_REFRESH_TOKEN;
const LOCALE = 'de-DE';
const API_BASE = 'https://api.amazonalexa.com';
const STATUS_TIMEOUT_MS = 3 * 60 * 1000;
const STATUS_POLL_MS = 5000;

function required(value, name) {
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

async function responseJson(response, label) {
  const body = await response.text();
  let payload = {};
  if (body) {
    try { payload = JSON.parse(body); } catch { payload = { message: body }; }
  }
  if (!response.ok) {
    const message = payload.message || payload.error_description || payload.error || response.statusText;
    throw new Error(`${label} failed (HTTP ${response.status}): ${message}`);
  }
  return payload;
}

async function getAccessToken() {
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: required(REFRESH_TOKEN, 'ALEXA_LWA_REFRESH_TOKEN'),
    client_id: required(CLIENT_ID, 'ALEXA_LWA_CLIENT_ID'),
    client_secret: required(CLIENT_SECRET, 'ALEXA_LWA_CLIENT_SECRET')
  });
  const response = await fetch('https://api.amazon.com/auth/o2/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body
  });
  const payload = await responseJson(response, 'Login with Amazon token refresh');
  return required(payload.access_token, 'LWA access_token response');
}

async function smapiRequest(path, accessToken, options = {}) {
  const response = await fetch(API_BASE + path, {
    ...options,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${accessToken}`,
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers
    }
  });
  return { response, payload: await responseJson(response, 'Alexa Skill Management API') };
}

async function waitForModelBuild(skillId, accessToken) {
  const deadline = Date.now() + STATUS_TIMEOUT_MS;
  const path = `/v1/skills/${encodeURIComponent(skillId)}/status?resource=interactionModel`;

  while (Date.now() < deadline) {
    const { payload } = await smapiRequest(path, accessToken);
    const localeStatus = payload.interactionModel?.[LOCALE]?.lastUpdateRequest;
    const status = localeStatus?.status;

    if (status === 'SUCCEEDED') {
      console.log(`Alexa interaction model ${LOCALE} build succeeded (version ${payload.interactionModel[LOCALE].version || 'unknown'}).`);
      return;
    }
    if (status === 'FAILED') {
      const errors = (localeStatus.errors || []).map(item => item.message || item.code).filter(Boolean);
      throw new Error(`Alexa interaction model build failed: ${errors.join('; ') || 'No error details returned'}`);
    }
    if (status !== 'IN_PROGRESS') {
      throw new Error(`Unexpected Alexa interaction model build status: ${status || 'missing'}`);
    }

    console.log('Alexa interaction model build is still in progress...');
    await new Promise(resolve => setTimeout(resolve, STATUS_POLL_MS));
  }

  throw new Error('Timed out waiting for the Alexa interaction model build (3 minutes). Lambda deployment was not started.');
}

async function main() {
  const skillId = required(SKILL_ID, 'ALEXA_SKILL_ID');
  const modelPath = 'skill-package/interactionModels/custom/de-DE.json';
  const file = JSON.parse(await fs.readFile(modelPath, 'utf8'));
  const interactionModel = file.interactionModel;
  if (!interactionModel?.languageModel?.intents?.some(intent => intent.name === 'NowPlayingIntent')) {
    throw new Error('The de-DE interaction model does not contain NowPlayingIntent.');
  }

  const accessToken = await getAccessToken();
  const path = `/v1/skills/${encodeURIComponent(skillId)}/stages/development/interactionModel/locales/${LOCALE}`;
  const { response } = await smapiRequest(path, accessToken, {
    method: 'PUT',
    body: JSON.stringify({
      description: 'Parsec Media interaction model deployed by GitHub Actions',
      version: interactionModel
    })
  });

  if (response.status !== 202) {
    throw new Error(`Alexa accepted an unexpected interaction model response: HTTP ${response.status}`);
  }
  console.log(`Submitted the Parsec Media ${LOCALE} interaction model to Alexa.`);
  await waitForModelBuild(skillId, accessToken);
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});

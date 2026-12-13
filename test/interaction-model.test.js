'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const model = require('../skill-package/interactionModels/custom/de-DE.json');

test('free-form music intent captures natural German command lead-ins', () => {
  const intent = model.interactionModel.languageModel.intents
    .find(item => item.name === 'SearchAndPlayIntent');

  assert.ok(intent, 'SearchAndPlayIntent must exist');
  assert.ok(intent.slots.some(slot => slot.name === 'query' && slot.type === 'AMAZON.SearchQuery'));
  for (const sample of [
    'und {query}',
    'mach {query}',
    'mach mal {query}',
    'sag mir {query}',
    'sag mal {query}',
    'kannst du {query}',
    'kannst du bitte {query}',
    'ich hätte gern {query}',
    'ich will {query}',
    'bitte {query}'
  ]) {
    assert.ok(intent.samples.includes(sample), 'Missing natural-language sample: ' + sample);
  }
});

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { caseEvidence, createClaudeAdvisor } from '../claude.mjs';

const sample = JSON.parse(readFileSync(new URL('../public/sample.json', import.meta.url)));
const reply = (choice, message) => Response.json({ content: [{ type: 'text', text: JSON.stringify({ choice, message }) }] });

test('Claude receives only server-selected evidence and supports eligible options', async () => {
  let calls = 0;
  const advise = createClaudeAdvisor(sample, {
    apiKey: 'test-key',
    async request(url, options) {
      calls++;
      assert.equal(url, 'https://api.anthropic.com/v1/messages');
      assert.equal(options.headers['x-api-key'], 'test-key');
      const payload = JSON.parse(options.body);
      const evidence = JSON.parse(payload.messages[0].content);
      assert.equal(evidence.options.length, 4);
      assert.equal(evidence.options.find(item => item.id === 'OPT-0001').status, 'Eligible');
      assert.deepEqual(payload.output_config.format.schema.properties.choice.enum, ['review', 'OPT-0001']);
      assert.doesNotMatch(options.body, /Marcus Bell|private note/);
      return reply('OPT-0001', 'United has a nonstop before the meeting.');
    },
  });

  const inputs = { caseId: 'RB-1001', note: 'private note' };
  const expected = { source: 'claude', optionId: 'OPT-0001', message: 'United has a nonstop before the meeting.' };
  assert.deepEqual(await advise(inputs), expected);
  assert.deepEqual(await advise(inputs), expected);
  assert.equal(calls, 1);
});

test('a model response cannot make a blocked flight eligible', async () => {
  const advise = createClaudeAdvisor(sample, {
    apiKey: 'test-key', request: async () => reply('OPT-0001', 'Choose a flight from another case.'),
  });
  assert.deepEqual(await advise({ caseId: 'RB-1009' }), { source: 'rules', reason: 'unavailable' });
  assert.deepEqual(caseEvidence(sample, { caseId: 'RB-1009' }).allowed, []);
});

test('approved evidence updates the candidate set and unsupported inputs are rejected', () => {
  assert.deepEqual(caseEvidence(sample, { caseId: 'RB-1003', airportVerified: true }).allowed, ['OPT-0012']);
  assert.equal(caseEvidence(sample, { caseId: 'RB-1001', airportVerified: true }), null);
  assert.equal(caseEvidence(sample, { caseId: 'RB-1009', deadline: 'invented' }), null);
});

test('a missing key uses rules without contacting Claude', async () => {
  const advise = createClaudeAdvisor(sample, { request: async () => assert.fail('Unexpected model call') });
  assert.deepEqual(await advise({ caseId: 'RB-1001' }), { source: 'rules', reason: 'unconfigured' });
});

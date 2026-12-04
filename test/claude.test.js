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
      assert.equal(Object.hasOwn(evidence, 'airportVerified'), false);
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
  const alternate = caseEvidence(sample, { caseId: 'RB-1003', airportVerified: true });
  assert.deepEqual(alternate.allowed, ['OPT-0012']);
  assert.equal(alternate.evidence.airportVerified, true);
  assert.equal(caseEvidence(sample, { caseId: 'RB-1001', airportVerified: true }), null);
  assert.equal(caseEvidence(sample, { caseId: 'RB-1009', deadline: 'invented' }), null);
});

test('a missing key uses rules without contacting Claude', async () => {
  const advise = createClaudeAdvisor(sample, { request: async () => assert.fail('Unexpected model call') });
  assert.deepEqual(await advise({ caseId: 'RB-1001' }), { source: 'rules', reason: 'unconfigured' });
});

test('policy analysis returns exact supported thresholds and flags fabricated ones', async () => {
  const advise = createClaudeAdvisor(sample, {
    apiKey: 'test-key',
    request: async () => Response.json({ content: [{ type: 'text', text: JSON.stringify({
      message: 'The $150 clause is a fare comparison.',
      rules: [
        { field: 'approvalAboveUsd', value: 200, excerpt: 'Changes that add more than $200 in total trip cost, including hotel nights, require approval from the Travel Manager.' },
        { field: 'approvalAboveUsd', value: 150, excerpt: 'Book the lowest logical fare within $150 of the lowest fare available for the travel window.' },
      ],
    }) }] }),
  });
  const answer = await advise({ caseId: 'RB-1001', kind: 'policy' });
  assert.deepEqual(answer.rules.map(rule => rule.value), [200]);
});

test('drafting an approval message accepts a policy exception and rejects hold claims for it', async () => {
  const advise = createClaudeAdvisor(sample, {
    apiKey: 'test-key', request: async (_, options) => {
      const evidence = JSON.parse(JSON.parse(options.body).messages[0].content);
      assert.equal(evidence.action, 'approval');
      assert.equal(evidence.option.id, 'OPT-0002');
      return Response.json({ content: [{ type: 'text', text: '{"message":"Please review the $289 extra hotel cost."}' }] });
    },
  });
  const input = { caseId: 'RB-1001', kind: 'message', optionId: 'OPT-0002' };
  assert.deepEqual(await advise({ ...input, action: 'hold' }), { source: 'rules', reason: 'invalid' });
  assert.equal((await advise({ ...input, action: 'approval' })).message, 'Please review the $289 extra hotel cost.');
});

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

test('Claude approval draft preserves Ruth’s reason, proposed flights, policy conflict and cost', async () => {
  const reason = 'Preserve the original arrival airport, IAD.';
  const advise = createClaudeAdvisor(sample, {
    apiKey: 'test-key', request: async (_, options) => {
      const evidence = JSON.parse(JSON.parse(options.body).messages[0].content);
      assert.equal(evidence.action, 'approval');
      assert.equal(evidence.option.flights, 'UA 2263 + UA 1730');
      assert.equal(evidence.agentJustification, reason);
      assert.equal(Object.hasOwn(evidence.option, 'id'), false);
      return Response.json({ content: [{ type: 'text', text: '{"message":"Please reply when you have a chance so we can see whether we can move forward."}' }] });
    },
  });
  const input = { caseId: 'RB-1003', airportVerified: true, kind: 'message', optionId: 'OPT-0010', reason };
  assert.deepEqual(await advise({ ...input, action: 'hold' }), { source: 'rules', reason: 'invalid' });
  const { message } = await advise({ ...input, action: 'approval' });
  assert.ok(message.includes(reason));
  assert.match(message, /UA 2263 \+ UA 1730.*Added trip cost: \$0.*lowest available economy fare.*DL 2414.*\$46 cheaper.*eligible/);
  assert.doesNotMatch(message, /OPT-|Please reply/);
  assert.equal(message.match(/Please /g).length, 1);
});

test('traveler draft contains one response request even when Claude adds one', async () => {
  const advise = createClaudeAdvisor(sample, {
    apiKey: 'test-key',
    request: async () => Response.json({ content: [{ type: 'text', text: '{"message":"Please reply to confirm this works."}' }] }),
  });
  const { message } = await advise({ caseId: 'RB-1001', kind: 'message', optionId: 'OPT-0001', action: 'hold' });
  assert.match(message, /UA 2214/);
  assert.equal(message.match(/Please /g).length, 1);
  assert.doesNotMatch(message, /Please reply|OPT-/);
});

test('follow-ups receive the agent’s question and the selected meeting source', async () => {
  const advise = createClaudeAdvisor(sample, {
    apiKey: 'test-key',
    request: async (_, options) => {
      const evidence = JSON.parse(JSON.parse(options.body).messages[0].content);
      assert.equal(evidence.question, 'Why is UA 2190 unavailable?');
      assert.equal(evidence.case.commitment.chosenSource, 'Trip purpose · Oct 20');
      assert.equal(evidence.case.options.find(item => item.flights === 'UA 2190').status, 'Misses commitment');
      return Response.json({ content: [{ type: 'text', text: '{"message":"It lands after the earlier meeting."}' }] });
    },
  });
  const result = await advise({ caseId: 'RB-1009', deadline: '2026-11-17 13:00', kind: 'followup', question: 'Why is UA 2190 unavailable?' });
  assert.deepEqual(result, {source: 'claude', message: 'It lands after the earlier meeting.'});
});

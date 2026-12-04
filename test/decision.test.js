import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { evaluate, GUIDE, queueStatus } from '../public/decision.js';

const data = JSON.parse(readFileSync(new URL('../public/sample.json', import.meta.url)));
const record = id => data.cases.find(item => item.case_id === id);
const cases = (id, state, seats) => evaluate(record(id), data.options.filter(item => item.case_id === id), state, seats);
const eligible = results => results.filter(result => result.status === 'Eligible').map(result => result.option.option_id);
const statusFor = (results, id) => results.find(result => result.option.option_id === id).status;

test('the United nonstop is eligible and an extra hotel night requires approval', () => {
  const results = cases('RB-1001');
  assert.deepEqual(eligible(results), ['OPT-0001']);
  assert.equal(statusFor(results, 'OPT-0002'), 'Approval required');
  assert.equal(statusFor(results, 'OPT-0003'), 'Misses commitment');
  assert.equal(statusFor(results, 'OPT-0004'), 'Outside policy');
});

test('the confirmed meeting source changes eligibility', () => {
  const id = 'RB-1009';
  const [original, updated] = GUIDE[id].timing;
  assert.deepEqual(eligible(cases(id)), []);
  assert.deepEqual(eligible(cases(id, { deadline: original.value })), []);
  assert.equal(queueStatus(record(id), { deadline: original.value }), 'Needs review');
  const updatedResults = cases(id, { deadline: updated.value });
  assert.equal(eligible(updatedResults)[0], 'OPT-0032');
  assert.equal(statusFor(updatedResults, 'OPT-0035'), 'Misses commitment');
  assert.equal(queueStatus(record(id), { deadline: updated.value }), 'Ready for agent');
});

test('the off-United option wins under lowest-fare policy after the airport is verified', () => {
  const id = 'RB-1003';
  assert.equal(statusFor(cases(id), 'OPT-0012'), 'Verify airport');
  assert.equal(statusFor(cases(id), 'OPT-0010'), 'Outside policy');
  assert.deepEqual(eligible(cases(id, { airportVerified: true })), ['OPT-0012']);
});

test('a four-person group cannot act on a two-seat replacement', () => {
  const result = cases('RB-1013', {}, 4);
  assert.equal(statusFor(result, 'OPT-0040'), 'Unavailable');
  assert.equal(statusFor(result, 'OPT-0041'), 'Review');
  assert.deepEqual(eligible(result), []);
});

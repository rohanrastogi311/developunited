import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { nonstopGuidance, verifiedPolicyRules } from '../public/decision.js';
import { changeMeetingTime, confirmDraft, holdExpired, HOUR, lane, optionsFor, prepareRecords, recommendation, recordedMetrics, stageDecision, TABS } from '../public/workflow.js';

const sample = JSON.parse(readFileSync(new URL('../public/sample.json', import.meta.url)));
const records = prepareRecords(sample);
const find = id => records.find(item => item.case_id === id);
const stage = (record, state, optionId, info) => stageDecision(record, state, optionId, info).draft;

test('the queue starts with six actionable cases and keeps linked groups out of bulk', () => {
  assert.equal(records.filter(record => lane(record, {}) === TABS[0]).length, 6);
  assert.equal(lane(find('RB-1013'), {}), TABS[1]);
  assert.equal(lane(find('RB-1012'), { closed: 'Traveler kept the original' }), TABS[3]);
});

test('guidance updates eligibility using code', () => {
  assert.equal(nonstopGuidance('She can’t do connections.'), true);
  const result = optionsFor(find('RB-1009'), {
    deadline: '2026-11-18 10:00', guidance: { text: 'No connections', nonstopOnly: true, pending: false },
  });
  assert.equal(result.find(item => item.option.option_id === 'OPT-0033').status, 'Guidance conflict');
  assert.ok(recommendation(find('RB-1001'), {}));
  assert.equal(recommendation(find('RB-1001'), { guidance: { pending: true } }), undefined);
});

test('alternatives and exceptions require a reason and hard failures cannot be staged', () => {
  const record = find('RB-1001');
  assert.match(stageDecision(record, {}, 'OPT-0002').error, /reason/);
  assert.equal(stage(record, {}, 'OPT-0002', { reason: 'Traveler cannot leave before seven.' }).type, 'approval');
  assert.match(stageDecision(record, {}, 'OPT-0003', { reason: 'Try anyway' }).error, /separate review/);
  const other = find('RB-1009');
  const state = { deadline: '2026-11-18 10:00' };
  assert.match(stageDecision(other, state, 'OPT-0034').error, /reason/);
  assert.equal(stage(other, state, 'OPT-0034', { reason: 'Fits traveler schedule.' }).override, true);
});

test('send rechecks a staged selection and starts a 36-hour timer only upon confirmation', () => {
  const record = find('RB-1001');
  const draft = stage(record, {}, 'OPT-0001');
  assert.ok(draft);
  assert.equal(draft.expiresAt, undefined);
  assert.ok(confirmDraft(record, { draft: { ...draft, message: ' ' } }).error);
  assert.ok(confirmDraft(record, { draft, inventoryRecheck: true }).error);
  const confirmed = confirmDraft(record, { draft }, 1000);
  assert.equal(confirmed.action.expiresAt, 1000 + 36 * HOUR);
  assert.equal(lane(record, confirmed, 1000), TABS[2]);
  assert.equal(holdExpired(confirmed, 1000 + 36 * HOUR), true);
  assert.equal(lane(record, confirmed, 1000 + 36 * HOUR), TABS[1]);
});

test('signed-off rules must have a documented, supported value', () => {
  const policy = find('RB-1001').policy;
  const excerpt = 'Changes that add more than $200 in total trip cost, including hotel nights, require approval from the Travel Manager.';
  const rule = { field: 'approvalAboveUsd', value: 200, excerpt };
  assert.deepEqual(verifiedPolicyRules(policy, [rule, { ...rule, value: 150 }, { ...rule, excerpt: 'Invented quote about approval' }]), [rule]);
});

test('off-United share and commitment errors use recorded outcomes', () => {
  const metrics = recordedMetrics([
    { action: { reference: 'OPT-0001', override: false, handlingMs: 22000 }, outcome: { booked: 'United', missed: false } },
    { action: { reference: null, override: true, reason: 'Policy exception' }, outcome: { booked: 'Other', missed: true, auditError: true } },
    { action: { reference: 'OPT-0007', override: false } },
  ]);
  assert.equal(metrics.accepted, 2);
  assert.equal(metrics.booked, 2);
  assert.equal(metrics.offUnited, 1);
  assert.equal(metrics.missedCommitments, 1);
  assert.deepEqual(metrics.overrides, ['Policy exception']);
});

test('a meeting-time switch invalidates Mateo’s staged flight until it is restaged', () => {
  const record = find('RB-1009');
  const later = '2026-11-18 10:00';
  const earlier = '2026-11-17 13:00';
  assert.equal(recommendation(record, {})?.option.flights, undefined);
  assert.equal(recommendation(record, { deadline: later })?.option.flights, 'UA 2190');
  assert.equal(recommendation(record, { deadline: earlier }), undefined);
  const draft = stage(record, { deadline: later }, 'OPT-0032');
  const switched = { deadline: later, draft, ...changeMeetingTime(record, { deadline: later, draft }, earlier) };
  assert.equal(switched.draft.needsReview, true);
  assert.match(confirmDraft(record, switched).error, /invalidated/);
  const restored = { ...switched, ...changeMeetingTime(record, switched, later) };
  assert.match(confirmDraft(record, restored).error, /invalidated/);
  const replacement = stage(record, restored, 'OPT-0032');
  assert.ok(confirmDraft(record, { ...restored, draft: replacement }).action);
});

test('ordinary missing-arrival case recalculates timing without granting policy clearance', () => {
  const record = find('RB-1039');
  const state = { arrivalCutoff: '2026-11-16 08:00', arrivalSource: 'Traveler call' };
  const results = optionsFor(record, state);
  assert.equal(results.find(row => row.option.flights === 'UA 1411').status, 'Timing verified');
  assert.equal(results.find(row => row.option.flights === 'UA 1638').status, 'Misses commitment');
  assert.equal(lane(record, state), TABS[1]);
  assert.ok(stageDecision(record, state, results[0].option.option_id).error);
});

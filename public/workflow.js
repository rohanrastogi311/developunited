import { evaluate, FAST_CASES, GUIDE, verifiedPolicyRules, missingArrivalAirport } from './decision.js';

export const TABS = ['Ready to approve', 'Needs your call', 'Waiting on someone', 'No action'];
export const HOLD_HOURS = 36;
export const HOUR = 3600000;

export function prepareRecords(data) {
  return data.cases.map(record => ({
    ...record,
    traveler: data.travelers.find(item => item.traveler_id === record.traveler_id) ?? { name: 'Unknown traveler' },
    policy: data.policies.find(item => item.company_id === record.company_id) ?? { company: 'Unknown account' },
    options: data.options.filter(item => item.case_id === record.case_id),
    segments: data.segments.filter(item => item.case_id === record.case_id).sort((a, b) => Number(a.seq) - Number(b.seq)),
    partySize: record.trip_group_id ? data.cases.filter(item => item.trip_group_id === record.trip_group_id).length : 1,
  }));
}

export function caseState(store, record) {
  const item = store.cases[record.case_id] ?? {};
  return {
    ...item,
    guidance: item.guidance ?? store.preferences[record.traveler_id],
    rules: verifiedPolicyRules(record.policy, store.policies[record.company_id]),
  };
}

export function optionsFor(record, state) {
  return evaluate(record, record.options, state, record.partySize);
}

export function recommendation(record, state) {
  return optionsFor(record, state).find(item => item.status === 'Eligible');
}

export function holdExpired(state, now = Date.now()) {
  return state.action?.type === 'hold' && !state.outcome?.booked && Boolean(state.action.expiresAt) && state.action.expiresAt <= now;
}

export function lane(record, state, now = Date.now()) {
  if (state.closed || state.outcome?.booked) return TABS[3];
  if (holdExpired(state, now)) return TABS[1];
  if (state.action) return TABS[2];
  if (state.draft?.needsReview) return TABS[1];
  return recommendation(record, state) ? TABS[0] : TABS[1];
}

export function queueReason(record, state) {
  if (state.outcome?.booked) return 'Booking outcome recorded';
  if (state.closed) return state.closed;
  if (holdExpired(state)) return 'Hold expired. Recheck inventory.';
  if (state.action?.type === 'hold') return 'Traveler response pending';
  if (state.action?.type === 'approval') return 'Corporate approval pending';
  if (state.draft?.needsReview) return 'Staged flight needs review';
  if (state.draft) return 'Staged for review';
  if (state.inventoryRecheck) return 'Recheck seats after the hold expired';
  if (state.guidance?.pending) return 'Confirm traveler guidance';
  if (record.trip_group_id) return `Review together · ${record.partySize} travelers`;
  if (record.case_id === 'RB-1012') return '20-minute retime. Check whether the traveler can keep it.';
  if (missingArrivalAirport(record)) {
    if (!state.arrivalCutoff) return 'Confirm latest acceptable arrival';
    return optionsFor(record, state).some(item => item.status === 'Timing verified')
      ? 'Arrival verified · Policy and itinerary review remains'
      : 'No same-airport option meets the verified cutoff';
  }
  if (record.case_id === 'RB-1009' && state.deadline) {
    return recommendation(record, state) ? 'Meeting time confirmed' : 'No flight meets the confirmed deadline';
  }
  if (record.case_id === 'RB-1003' && state.airportVerified) return 'Alternate airport verified';
  return GUIDE[record.case_id]?.queueReason || (FAST_CASES.has(record.case_id) ? 'United nonstop prechecked' : 'Verify itinerary, policy and timing');
}

export function actionType(result) {
  if (result?.status === 'Eligible') return 'hold';
  if (['Approval required', 'Outside policy'].includes(result?.status)) return 'approval';
  return null;
}

export function changeMeetingTime(record, state, deadline) {
  if (deadline && !GUIDE[record.case_id]?.timing?.some(source => source.value === deadline)) return {};
  const patch = { deadline };
  if (state.draft) {
    const selected = optionsFor(record, { ...state, deadline }).find(item => item.option.option_id === state.draft.optionId);
    if (actionType(selected) !== state.draft.type) patch.draft = { ...state.draft, needsReview: true };
  }
  return patch;
}

export function stageDecision(record, state, optionId, { reason = '', recommendedId, now = Date.now() } = {}) {
  if (state.action || state.closed || state.outcome?.booked) return { error: 'This case already has a recorded action.' };
  const result = optionsFor(record, state).find(item => item.option.option_id === optionId);
  const type = actionType(result);
  if (!type) return { error: 'This option needs a separate review before it can be staged.' };
  const reference = recommendedId ?? recommendation(record, state)?.option.option_id ?? null;
  const override = type === 'approval' || reference !== optionId;
  if (override && !reason.trim()) return { error: 'Add a reason for the override or exception.' };
  const approver = record.policy.approver_role || 'corporate approver';
  const message = composeDraft(record, state, result, type, reason);
  return { draft: { type, optionId, reference, reason: reason.trim(), override, stagedAt: now, message, recipient: type === 'hold' ? 'Traveler' : approver } };
}

const redactOptionIds = text => text.replace(/bOPT-d+b/gi, '').replace(/ {2,}/g, ' ').trim();

export function composeDraft(record, state, result, type, reason = '', introduction = '') {
  const { option, cost, detail } = result;
  const flight = `${option.flights} (${option.route})`;
  const intro = redactOptionIds(introduction);
  if (type === 'hold') {
    return [intro || 'Your itinerary was disrupted.', `We can offer ${flight}, departing ${option.depart_local} local.`,
      'Please confirm whether this works before the hold expires.'].join(' ');
  }
  const lowerFare = optionsFor(record, state).find(item => ['Eligible', 'Verify airport'].includes(item.status) && item.cost < cost);
  const conflict = lowerFare && record.case_id === 'RB-1003'
    ? `The client requires the lowest available economy fare. ${lowerFare.option.flights} is $${cost - lowerFare.cost} cheaper${lowerFare.status === 'Eligible' ? ' and eligible' : ', with alternate airport verification pending'}.`
    : detail;
  const amount = cost < 0 ? `−$${Math.abs(cost)}` : `$${cost}`;
  return [intro || 'I’m requesting a travel policy exception.',
    `Proposed flight: ${flight}. Added trip cost: ${amount}.`,
    `Policy conflict: ${conflict} Agent justification: ${redactOptionIds(reason)}`,
    'Please confirm whether this exception is approved.'].join(' ');
}

export function reviewDraft(record, state) {
  const draft = state.draft;
  if (!draft || state.action || state.closed) return { error: 'This item is no longer staged.' };
  if (draft.needsReview) return { error: 'Meeting time changed and invalidated this flight. Return to the case and stage a new selection.' };
  const current = optionsFor(record, state).find(item => item.option.option_id === draft.optionId);
  if (actionType(current) !== draft.type) return { error: 'Eligibility changed. Return to the case and select again.' };
  if (!draft.message.trim()) return { error: 'Enter a message before approval.' };
  const traveler = record.traveler;
  if (draft.type === 'hold' && (traveler.email_status?.startsWith('Bouncing') && traveler.mobile_on_file === 'No'
    || traveler.preferred_contact === 'Via EA only')) return { error: 'Confirm an authorized contact route first.' };
  if (draft.type === 'approval' && record.policy.approver_status?.startsWith('Out of office')) {
    return { error: 'The approver is out of office. Verify a delegate before sending.' };
  }
  return { draft, current };
}

export function confirmDraft(record, state, now = Date.now()) {
  const review = reviewDraft(record, state);
  if (review.error) return review;
  const { draft } = review;
  return { action: { ...draft, sentAt: now, expiresAt: draft.type === 'hold' ? now + HOLD_HOURS * HOUR : null } };
}

export function recordedMetrics(items) {
  const sent = items.flatMap(item => item.history ?? (item.action ? [item.action] : []));
  const recommended = sent.filter(item => item.reference);
  const durations = sent.map(item => item.handlingMs).filter(value => Number.isFinite(value));
  const outcomes = items.map(item => item.outcome).filter(Boolean);
  const booked = outcomes.filter(item => item.booked);
  return {
    accepted: recommended.filter(item => !item.override).length,
    recommended: recommended.length,
    overrides: sent.filter(item => item.override).map(item => item.reason),
    averageSeconds: durations.length ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length / 1000) : null,
    auditErrors: outcomes.filter(item => item.auditError).length,
    audited: outcomes.filter(item => item.auditError != null).length,
    missedCommitments: outcomes.filter(item => item.missed).length,
    checkedCommitments: outcomes.filter(item => item.missed != null).length,
    offUnited: booked.filter(item => item.booked === 'Other').length,
    booked: booked.length,
  };
}

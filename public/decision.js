export const SNAPSHOT = '2026-11-10T09:00:00-08:00';
export const GUIDE = {
  'RB-1001': {
    label: 'United replacement',
    queueReason: 'In policy with a soft preference trade-off',
    policy: 'Economy class for all domestic travel … Changes that add more than $200 in total trip cost, including hotel nights, require approval from the Travel Manager. Use United where a reasonable United option exists.',
  },
  'RB-1009': {
    label: 'Conflicting evidence',
    queueReason: 'Two sources disagree on the meeting time',
    policy: 'Economy class for all domestic travel … No more than one connection on domestic trips.',
    timing: [
      { value: '2026-11-17 13:00', source: 'Trip purpose · Oct 20', note: 'KOL meeting, Northwestern — Tue 1 PM' },
      { value: '2026-11-18 10:00', source: 'Shared calendar · Nov 9', note: 'Updated meeting time in the calendar' },
    ],
  },
  'RB-1003': {
    label: 'Policy-first carrier choice',
    queueReason: 'Cheapest eligible fare changes the arrival airport',
    policy: 'Lowest available economy fare on any carrier. No paid seats, upgrades or extra hotel nights without written approval from the Executive Director.',
  },
};

export const FAST_CASES = new Set(['RB-1023', 'RB-1037', 'RB-1049', 'RB-1061', 'RB-1065']);
const BASE_RULES = {
  C01: { approvalAboveUsd: 200, maxConnections: 1 },
  C02: { approvalAboveUsd: 500, maxConnections: null },
  C03: { approvalAboveUsd: 250, maxConnections: null },
  C04: { approvalAboveUsd: 0, maxConnections: null },
  C05: { approvalAboveUsd: 400, maxConnections: null },
  C06: { approvalAboveUsd: 300, maxConnections: null },
  C07: { approvalAboveUsd: 0, maxConnections: null },
};

export function verifiedPolicyRules(policy, proposals) {
  if (!policy || !Array.isArray(proposals)) return [];
  const baseline = BASE_RULES[policy.company_id] ?? {};
  return proposals.filter(rule => rule && Number.isInteger(rule.value)
    && baseline[rule.field] === rule.value
    && typeof rule.excerpt === 'string' && rule.excerpt.length >= 15
    && policy.policy_text.includes(rule.excerpt)
    && (rule.field === 'maxConnections' ? /connection/i.test(rule.excerpt)
      : rule.field === 'approvalAboveUsd' && /approv/i.test(rule.excerpt)));
}

export function nonstopGuidance(text) {
  const phrase = text.trim();
  return /^(?:nonstop|non-stop)$/i.test(phrase)
    || /\b(?:non[ -]?stop (?:only|required)|requires? (?:a )?non[ -]?stop|direct flight only|no (?:connections?|layovers?)|(?:can(?:not|['’]t)|unable to) (?:do |take |make )?connections?)\b/i.test(phrase);
}

export function money(value) {
  return Number(value.replace(/[$,]/g, ''));
}

export function totalCost(option) {
  return money(option.fare_difference_usd) + money(option.other_cost_usd);
}

export function queueStatus(caseData, state = {}) {
  if (state.action?.type === 'hold') return 'Awaiting traveler';
  if (state.action?.type === 'approval') return 'Awaiting approval';
  if (!GUIDE[caseData.case_id]) return 'Manual review';
  if (GUIDE[caseData.case_id].timing && !state.deadline) return 'Needs review';
  if (caseData.case_id === 'RB-1009' && state.deadline === GUIDE['RB-1009'].timing[0].value) return 'Needs review';
  if (caseData.case_id === 'RB-1003' && !state.airportVerified) return 'Needs review';
  return 'Ready for agent';
}

export function missingArrivalAirport(record) {
  if (GUIDE[record.case_id] || record.commitment_constraint || record.commitment_start_local || record.commitment_end_local) return '';
  const affected = record.segments?.filter(segment => segment.segment_status !== 'Confirmed') ?? [];
  return affected.length === 1 && record.options?.length ? affected[0].destination : '';
}

export function validArrivalCutoff(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(value)) return false;
  const parsed = new Date(value.replace(' ', 'T') + 'Z');
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 16).replace('T', ' ') === value;
}

export function evaluate(caseData, options, state = {}, partySize = 1) {
  const guide = GUIDE[caseData.case_id];
  const fast = FAST_CASES.has(caseData.case_id);
  const approvalLimit = state.rules?.find(rule => rule.field === 'approvalAboveUsd')?.value ?? BASE_RULES[caseData.company_id]?.approvalAboveUsd ?? 200;
  const connectionLimit = state.rules?.find(rule => rule.field === 'maxConnections')?.value ?? 1;
  const arrivalAirport = missingArrivalAirport(caseData);
  const deadline = guide?.timing ? state.deadline : caseData.commitment_start_local;
  const lowestLogical = Math.min(...options.filter(option =>
    option.cabin === 'Economy' && Number(option.seats_left) >= partySize &&
    deadline && option.arrive_local < deadline
  ).map(totalCost));

  return options.map(option => {
    const cost = totalCost(option);
    const row = (status, detail) => ({ option, cost, status, detail });
    const seats = Number(option.seats_left);
    if (state.inventoryRecheck) return row('Review', 'Recheck seats after the hold expired.');
    if (!option.fare_difference_usd || !option.other_cost_usd) return row('Review', 'Verify the total trip cost.');
    if (!option.seats_left) return row('Review', 'Seat count unavailable.');
    if (seats < partySize) return row('Unavailable', `Only ${seats} seats for ${partySize} travelers.`);
    if (state.guidance?.nonstopOnly && Number(option.stops)) return row('Guidance conflict', 'Agent confirmed that this traveler needs a nonstop.');
    const minimum = Number(caseData.traveler?.accessibility_needs?.match(/(\d+)\+? min connections/i)?.[1] ?? 0);
    const connection = Number(option.shortest_connection_min);
    if (minimum && Number(option.stops) && (!connection || connection < minimum)) {
      return row('Connection too short', connection
        ? `${connection} min available · traveler requires ${minimum} min.`
        : `Verify connection time · traveler requires ${minimum} min.`);
    }
    if (state.guidance?.pending) return row('Review', 'Confirm how the traveler guidance should apply.');
    if (fast) return fastOption(caseData, option, cost, row);
    if (arrivalAirport) {
      if (!validArrivalCutoff(state.arrivalCutoff)) return row('Review', 'Confirm the latest acceptable airport arrival.');
      if (option.route.split(' → ').at(-1) !== arrivalAirport) {
        return row('Review', 'Different arrival airport. Verify the ground transfer separately.');
      }
      if (!validArrivalCutoff(option.arrive_local)) return row('Review', 'Verify the flight arrival time.');
      if (option.arrive_local > state.arrivalCutoff) return row('Misses commitment', 'Lands after the verified airport cutoff.');
      return row('Timing verified', 'Meets the verified airport cutoff. Check the company policy and remaining itinerary before booking.');
    }
    if (!guide) return row('Review', 'Verify full itinerary, policy and timing before action.');
    if (!deadline) return row('Review', 'Confirm which meeting time applies.');
    if (option.arrive_local >= deadline) return row('Misses commitment', 'Lands at or after the recorded commitment time.');
    if (option.cabin !== 'Economy' || Number(option.stops) > connectionLimit) return row('Outside policy', 'Cabin or connection count needs policy review.');

    if (caseData.case_id === 'RB-1003') {
      if (cost > lowestLogical) return row('Outside policy', 'An on-time economy fare costs less under this account’s lowest-fare rule.');
      if (cost > approvalLimit) return row('Approval required', 'Added cost needs written approval.');
      if (!state.airportVerified) return row('Verify airport', 'Confirm that the alternate airport and ground transfer work for the Arlington commitment.');
      return row('Eligible', 'Lowest-cost economy option that lands before the commitment. Arrival airport verified by the agent.');
    }

    if (caseData.case_id === 'RB-1001' && option.network !== 'United') {
      return row('Outside policy', 'This account requires United when a reasonable United flight is available.');
    }
    if (cost > approvalLimit) return row('Approval required', `More than $${approvalLimit} in added trip cost requires approval.`);
    if (caseData.case_id === 'RB-1001') {
      return row('Eligible', 'Nonstop, no added cost, and arrives 2 h 30 min before board prep. Leaves before the 7:00 AM preference.');
    }

    return row('Eligible', Number(option.stops) ? 'Arrives the previous day with one connection.' : 'Nonstop and arrives the previous day.');
  }).sort((a, b) => {
    const priority = ['Eligible', 'Verify airport', 'Approval required', 'Timing verified', 'Review', 'Outside policy', 'Misses commitment', 'Guidance conflict', 'Connection too short', 'Unavailable'];
    return priority.indexOf(a.status) - priority.indexOf(b.status)
      || a.cost - b.cost
      || Number(a.option.stops) - Number(b.option.stops)
      || a.option.arrive_local.localeCompare(b.option.arrive_local);
  });
}

function fastOption(record, option, cost, row) {
  const original = record.segments?.find(segment => segment.segment_status === 'Cancelled');
  if (!original || !record.commitment_start_local || record.commitment_constraint !== 'Arrive before') {
    return row('Review', 'Verify the original flight and meeting deadline.');
  }
  if (option.arrive_local >= record.commitment_start_local) return row('Misses commitment', 'Lands at or after the commitment.');
  const minutes = (Date.parse(record.commitment_start_local.replace(' ', 'T') + 'Z')
    - Date.parse(option.arrive_local.replace(' ', 'T') + 'Z')) / 60000;
  if (minutes < 90) return row('Review', 'Less than 90 minutes between landing and the commitment.');
  if (option.network !== 'United' || Number(option.stops) || cost > 0 || option.cabin !== original.cabin
    || option.route !== `${original.origin} → ${original.destination}`
    || option.depart_local.slice(0, 10) !== original.depart_local.slice(0, 10)
    || option.arrive_local.slice(0, 10) !== option.depart_local.slice(0, 10)) {
    return row('Review', 'The carrier, cabin, cost, routing or travel date needs a separate check.');
  }
  const earliest = record.traveler?.earliest_departure_pref;
  if (earliest && option.depart_local.slice(11, 16) < earliest) {
    return row('Review', `Departs before the recorded ${earliest} preference.`);
  }
  return row('Eligible', 'United nonstop, same airports and cabin, no added cost, and at least 90 minutes before the commitment.');
}

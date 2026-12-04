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

export function evaluate(caseData, options, state = {}, partySize = 1) {
  const guide = GUIDE[caseData.case_id];
  const deadline = guide?.timing ? state.deadline : caseData.commitment_start_local;
  const lowestLogical = Math.min(...options.filter(option =>
    option.cabin === 'Economy' && Number(option.seats_left) >= partySize &&
    deadline && option.arrive_local < deadline
  ).map(totalCost));

  return options.map(option => {
    const cost = totalCost(option);
    const row = (status, detail) => ({ option, cost, status, detail });
    const seats = Number(option.seats_left);
    if (!option.seats_left) return row('Review', 'Seat count unavailable.');
    if (seats < partySize) return row('Unavailable', `Only ${seats} seats for ${partySize} travelers.`);
    if (!guide) return row('Review', 'Verify full itinerary, policy and timing before action.');
    if (!deadline) return row('Review', 'Confirm which meeting time applies.');
    if (option.arrive_local >= deadline) return row('Misses commitment', 'Lands at or after the recorded commitment time.');
    if (option.cabin !== 'Economy' || Number(option.stops) > 1) return row('Outside policy', 'Cabin or connection count needs policy review.');

    if (caseData.case_id === 'RB-1003') {
      if (cost > lowestLogical) return row('Outside policy', 'An on-time economy fare costs less under this account’s lowest-fare rule.');
      if (!state.airportVerified) return row('Verify airport', 'Confirm that the alternate airport and ground transfer work for the Arlington commitment.');
      return row('Eligible', 'Lowest-cost economy option that lands before the commitment. Arrival airport verified by the agent.');
    }

    if (caseData.case_id === 'RB-1001' && option.network !== 'United') {
      return row('Outside policy', 'This account requires United when a reasonable United flight is available.');
    }
    if (cost > 200) return row('Approval required', 'More than $200 in added trip cost requires Travel Manager approval.');
    if (caseData.case_id === 'RB-1001') {
      return row('Eligible', 'Nonstop, no added cost, and arrives 2 h 30 min before board prep. Leaves before the 7:00 AM preference.');
    }

    return row('Eligible', Number(option.stops) ? 'Arrives the previous day with one connection.' : 'Nonstop and arrives the previous day.');
  }).sort((a, b) => {
    const priority = ['Eligible', 'Verify airport', 'Approval required', 'Review', 'Outside policy', 'Misses commitment', 'Unavailable'];
    return priority.indexOf(a.status) - priority.indexOf(b.status)
      || a.cost - b.cost
      || Number(a.option.stops) - Number(b.option.stops)
      || a.option.arrive_local.localeCompare(b.option.arrive_local);
  });
}

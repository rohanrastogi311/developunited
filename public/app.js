import { GUIDE, nonstopGuidance, totalCost, verifiedPolicyRules, missingArrivalAirport, validArrivalCutoff } from './decision.js';
import {
  TABS, HOUR, HOLD_HOURS, prepareRecords, caseState, optionsFor, recommendation,
  lane, queueReason, actionType, stageDecision, reviewDraft, confirmDraft, holdExpired, recordedMetrics, changeMeetingTime,
} from './workflow.js';

const app = document.querySelector('#app');
const live = document.querySelector('#live');
const storageKey = 'united-workflow-v2';
const emptyStore = () => ({ cases: {}, preferences: {}, policies: {} });
const store = loadStore();
const queueSelection = new Set();
const reviewExclusions = new Set();
const policyDrafts = new Map();
let records = [];
let queueTab = TABS[0];
let query = '';
let claudeEnabled = false;
let activeCase;
let openedAt;
let lastBatch = [];

function loadStore() {
  try {
    return { ...emptyStore(), ...JSON.parse(localStorage.getItem(storageKey)) };
  } catch {
    return emptyStore();
  }
}

function save() {
  localStorage.setItem(storageKey, JSON.stringify(store));
}

function updateCase(record, patch) {
  store.cases[record.case_id] = { ...store.cases[record.case_id], ...patch };
  save();
}

function announce(message) {
  live.textContent = message;
}

const stateFor = record => caseState(store, record);
const recordFor = id => records.find(item => item.case_id === id);
const e = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const countLabel = (count, one, many = one + 's') => `${count} ${count === 1 ? one : many}`;

function date(value, includeTime = false) {
  if (!value) return 'Unknown';
  const instant = new Date(value.replace(' ', 'T') + 'Z');
  if (Number.isNaN(instant.valueOf())) return value;
  const spec = { month: 'short', day: 'numeric', timeZone: 'UTC' };
  if (includeTime) Object.assign(spec, { hour: 'numeric', minute: '2-digit' });
  return new Intl.DateTimeFormat('en-US', spec).format(instant);
}

function cost(value) {
  return value ? `${value < 0 ? '−' : '+'}$${Math.abs(value).toLocaleString('en-US')}` : '$0';
}

function route(record) {
  const segments = record.segments.filter(item => item.segment_status !== 'Confirmed');
  return segments.length ? `${segments[0].origin} → ${segments.at(-1).destination}` : 'See itinerary';
}

function timer(expiresAt) {
  if (!expiresAt) return '';
  return `<span class="timer" data-expires="${expiresAt}"></span>`;
}

function updateTimers() {
  app.querySelectorAll('[data-expires]').forEach(node => {
    const minutes = Math.ceil((Number(node.dataset.expires) - Date.now()) / 60000);
    node.textContent = minutes <= 0 ? 'Hold expired' : `${Math.floor(minutes / 60)}h ${minutes % 60}m left`;
  });
}

function syncNav() {
  const drafts = records.filter(record => stateFor(record).draft).length;
  document.querySelector('#review-nav').textContent = drafts ? `Review and send (${drafts})` : 'Review and send';
  document.querySelector('#queue-nav').toggleAttribute('aria-current', location.hash !== '#/review' && !activeCase);
  document.querySelector('#review-nav').toggleAttribute('aria-current', location.hash === '#/review');
}

function filteredRecords() {
  return records.filter(record => {
    if (lane(record, stateFor(record)) !== queueTab) return false;
    return [record.traveler.name, record.policy.company, route(record), record.case_id]
      .some(value => value.toLowerCase().includes(query.trim().toLowerCase()));
  }).sort((a, b) => Number(Boolean(GUIDE[b.case_id])) - Number(Boolean(GUIDE[a.case_id]))
    || Number(a.days_until_departure) - Number(b.days_until_departure));
}

function bulkEligible(record) {
  const state = stateFor(record);
  return lane(record, state) === TABS[0] && !state.draft && !state.action && !state.guidance?.text;
}

function renderQueue() {
  document.title = 'Queue · United Rebooking Desk';
  const counts = Object.fromEntries(TABS.map(tab => [tab, records.filter(record => lane(record, stateFor(record)) === tab).length]));
  app.innerHTML = `<header class="page-title"><h1>Rebooking queue</h1><p>${countLabel(records.length, 'disruption')} · Nov 10 inventory snapshot</p></header>
    <nav class="queue-tabs" aria-label="Queue status">${TABS.map((tab, index) =>
      `<button type="button" data-tab="${index}" aria-pressed="${tab === queueTab}">${tab} <span>${counts[tab]}</span></button>`).join('')}</nav>
    <div class="queue-tools"><input type="search" id="search" aria-label="Search bookings" placeholder="Search traveler, route or case" value="${e(query)}">
      ${queueTab === TABS[0] ? '<button class="primary" id="stage-bulk" type="button" disabled>Review selected</button>' : ''}</div>
    <div id="queue-table"></div>`;
  app.querySelectorAll('[data-tab]').forEach(button => {
    button.onclick = () => {
      queueTab = TABS[Number(button.dataset.tab)];
      queueSelection.clear();
      renderQueue();
      app.querySelector(`[data-tab="${button.dataset.tab}"]`).focus();
    };
  });
  app.querySelector('#search').oninput = event => {
    query = event.target.value;
    queueSelection.clear();
    renderRows();
  };
  app.querySelector('#stage-bulk')?.addEventListener('click', () => {
    for (const id of queueSelection) {
      const record = recordFor(id);
      if (!bulkEligible(record)) continue;
      const state = stateFor(record);
      const best = recommendation(record, state);
      const result = stageDecision(record, state, best.option.option_id);
      if (result.draft) updateCase(record, { draft: result.draft });
    }
    queueSelection.clear();
    location.hash = '#/review';
  });
  renderRows();
}

function readyNextStep(record, state) {
  if (state.draft) {
    const { draft } = state;
    const flight = record.options.find(option => option.option_id === draft.optionId);
    if (!flight) return queueReason(record, state);
    if (reviewDraft(record, state).error) return `Review ${flight.flights} · staged item needs attention`;
    const action = draft.type === 'approval' ? 'policy exception' : 'traveler offer';
    return `Review ${flight.flights} · ${action} staged`;
  }

  const best = recommendation(record, state);
  if (!best) return queueReason(record, state);
  const amount = best.cost < 0 ? `saves ${cost(best.cost).slice(1)}` : `${cost(best.cost)} added`;
  const fit = record.case_id === 'RB-1003' ? 'DCA verified, lowest eligible fare' : 'in policy, on time';
  return `Offer ${best.option.flights} · ${fit}, ${amount}`;
}

function renderRows() {
  const rows = filteredRecords();
  const canBulk = queueTab === TABS[0];
  app.querySelector('#queue-table').innerHTML = rows.length ? `
    <div class="table-wrap"><table class="queue-table">
      <thead><tr>${canBulk ? '<th><input id="select-ready" type="checkbox" aria-label="Select all eligible cases"></th>' : ''}
      <th>Traveler</th><th>Trip</th><th>Departure</th><th>Next step</th></tr></thead>
      <tbody>${rows.map(record => {
        const state = stateFor(record);
        return `<tr>${canBulk ? `<td>${bulkEligible(record) ? `<input type="checkbox" data-queue-case="${record.case_id}" aria-label="Select ${e(record.traveler.name)}" ${queueSelection.has(record.case_id) ? 'checked' : ''}>` : ''}</td>` : ''}
          <td><a class="case-link" href="#/${record.case_id}">${e(record.traveler.name)}</a><small>${e(record.policy.company)} · ${record.case_id}</small></td>
          <td>${e(route(record))}<small>${e(record.disruption_type)}</small></td>
          <td>${e(date(record.first_affected_departure))}</td><td>${e(canBulk ? readyNextStep(record, state) : queueReason(record, state))}${timer(state.outcome?.booked ? null : state.action?.expiresAt)}</td></tr>`;
      }).join('')}</tbody></table></div>` : '<p class="empty">No cases in this view.</p>';
  const all = app.querySelector('#select-ready');
  const stage = app.querySelector('#stage-bulk');
  const choices = [...app.querySelectorAll('[data-queue-case]')];
  const counts = () => {
    if (all) {
      all.disabled = !choices.length;
      all.checked = choices.length > 0 && choices.every(item => item.checked);
      all.indeterminate = !all.checked && choices.some(item => item.checked);
    }
    if (stage) {
      stage.disabled = !queueSelection.size;
      stage.textContent = queueSelection.size ? `Review selected (${queueSelection.size})` : 'Review selected';
    }
  };
  if (all) all.onchange = () => {
    for (const choice of choices) {
      choice.checked = all.checked;
      queueSelection[all.checked ? 'add' : 'delete'](choice.dataset.queueCase);
    }
    counts();
  };
  choices.forEach(choice => {
    choice.onchange = () => { queueSelection[choice.checked ? 'add' : 'delete'](choice.dataset.queueCase); counts(); };
  });
  counts();
}

function commitment(record, state) {
  if (state.arrivalCutoff) return `Latest acceptable arrival at ${missingArrivalAirport(record)} · ${date(state.arrivalCutoff, true)} local`;
  const timing = GUIDE[record.case_id]?.timing;
  if (timing && !state.deadline) return `${record.commitment}. Shared calendar and booking notes disagree.`;
  const time = timing ? state.deadline : record.commitment_constraint === 'Depart after' ? record.commitment_end_local : record.commitment_start_local;
  return time ? `${record.commitment || 'Business commitment'} · ${record.commitment_constraint} ${date(time, true)}` : 'No business deadline recorded.';
}

function warnings(record, state) {
  const timing = GUIDE[record.case_id]?.timing;
  if (timing) {
    const source = timing.find(item => item.value === state.deadline);
    return `<div class="timing-choice">
      <label for="deadline">Which meeting time should we use?</label>
      <select id="deadline" ${state.action ? 'disabled' : ''}>
        <option value="">Choose a source</option>
        ${timing.map(item => `<option value="${e(item.value)}" ${state.deadline === item.value ? 'selected' : ''}>${e(date(item.value, true))} · ${e(item.source)}</option>`).join('')}
      </select>
      ${source ? `<small role="status">Using ${e(date(source.value, true))} from ${e(source.source)}.</small>` : ''}
    </div>`;
  }
  const airport = missingArrivalAirport(record);
  if (airport) return `<form id="arrival-proof" class="arrival-proof">
    <p>Latest arrival at ${e(airport)} is missing. ${e(record.trip_purpose || 'The workbook has no trip purpose for this case.')}</p>
    <div class="inline-form">
      <label>Latest arrival at ${e(airport)} (local)<input name="cutoff" type="datetime-local" value="${e(state.arrivalCutoff?.replace(' ', 'T'))}" required></label>
      <label>Verification source<input name="source" maxlength="100" required value="${e(state.arrivalSource)}" placeholder="Traveler or calendar"></label>
      <button class="secondary">Record verified arrival</button>
    </div>
    <small role="status">${state.arrivalCutoff ? `Verified with ${e(state.arrivalSource)}. Timing updated; policy and itinerary review remains.` : 'Allow for ground transfer when you enter the latest airport arrival.'}</small>
  </form>`;
  if (record.case_id === 'RB-1003') return `<label class="checkbox"><input id="verify-airport" type="checkbox" ${state.airportVerified ? 'checked' : ''} ${state.action ? 'disabled' : ''}> DCA arrival and ground transfer verified</label>`;
  if (record.partySize > 1) return `<p class="warning">${record.partySize} linked travelers. Repeated seat counts are shared.</p>`;
  if (record.traveler.accessibility_needs) return `<p class="warning">${e(record.traveler.accessibility_needs)}</p>`;
  return '';
}

function evidence(record) {
  const proposal = policyDrafts.get(record.company_id);
  const confirmed = stateFor(record).rules;
  return `<details class="evidence" ${proposal ? 'open' : ''}><summary>Evidence and company policy</summary>
    <div class="evidence-body">
      <p>${e(record.policy.policy_text || 'No policy on file.')}</p>
      ${record.segments.map(item => `<p>${e(item.flight)} · ${e(item.origin)} → ${e(item.destination)} · ${e(date(item.depart_local, true))} · ${e(item.segment_status)}</p>`).join('')}
      ${[record.traveler.profile_notes, record.agent_notes, record.commitment_source].filter(Boolean).map(value => `<p>${e(value)}</p>`).join('')}
      ${confirmed.map(rule => `<p>Signed off: ${e(ruleName(rule))}</p>`).join('')}
      ${claudeEnabled ? '<button class="secondary" id="extract-policy" type="button">Draft policy rules with Claude</button>' : ''}
      ${proposal ? `<p>${e(proposal.message)}</p>
        ${proposal.rules?.length ? `<form id="sign-policy">
          ${proposal.rules.map((rule, index) => `<label class="checkbox"><input name="rules" type="checkbox" value="${index}"> <span><strong>${e(ruleName(rule))}</strong><br>“${e(rule.excerpt)}”</span></label>`).join('')}
          <button class="secondary">Sign off selected rules</button>
        </form>` : ''}` : ''}
    </div></details>`;
}

function ruleName(rule) {
  return rule.field === 'maxConnections' ? `At most ${rule.value} domestic connections` : `Approval above $${rule.value} in added cost`;
}

function optionRows(results, recommended, selectable) {
  return results.map(({ option, cost: amount, status, detail }) => {
    const canChoose = selectable && actionType({ status });
    return `<tr>
      <td>${canChoose ? `<input type="radio" name="flight" aria-label="Select ${e(option.flights)}" value="${option.option_id}" ${option.option_id === recommended ? 'checked' : ''}>` : ''}</td>
      <td><strong>${e(option.flights)}</strong>${option.option_id === recommended ? '<small class="suggested">Recommended</small>' : ''}<small>${e(option.operating)} · ${e(option.cabin)}</small><small>${e(option.route)}</small></td>
      <td>${e(date(option.depart_local, true))}<small>Arrives ${e(date(option.arrive_local, true))}</small></td>
      <td>${e(option.seats_left || 'Unknown')}<small>${Number(option.stops) ? countLabel(Number(option.stops), 'stop') : 'Nonstop'}</small></td>
      <td>${e(cost(amount))}${option.other_cost_note ? `<small>${e(option.other_cost_note)}</small>` : ''}</td>
      <td><strong>${e(status === 'Eligible' ? 'In policy' : status)}</strong><small>${e(detail)}</small></td>
    </tr>`;
  }).join('');
}

function optionTable(results, best, selectable) {
  return `<div class="table-wrap"><table class="options"><thead><tr><th><span class="sr-only">Select flight</span></th>
    <th>Flight</th><th>Local times</th><th>Seats</th><th>Trip cost change</th><th>Policy and issues</th></tr></thead>
    <tbody>${optionRows(results, best, selectable)}</tbody></table></div>`;
}

function decisionSummary(record, state, best, results) {
  if (best) {
    if (record.case_id === 'RB-1003') return 'Lowest eligible economy fare. Saves $46 but changes the arrival airport from IAD to DCA. The ground transfer is verified.';
    const alternative = results.find(item => item !== best && item.status === 'Eligible');
    const tradeOff = best.detail.includes('preference') || record.case_id === 'RB-1003' || !alternative
      ? '' : ` The next eligible option is ${alternative.option.flights}, arriving ${date(alternative.option.arrive_local, true)} local.`;
    return best.detail + tradeOff;
  }
  if (GUIDE[record.case_id]?.timing) {
    return state.deadline
      ? 'No listed flight makes this meeting time. Verify whether the other source is current or search for more inventory.'
      : 'Which meeting time is current? Choose the verified source above to compare eligible flights.';
  }
  if (record.case_id === 'RB-1003' && !state.airportVerified) return 'Can the traveler land at DCA? Verify the airport and ground transfer to compare the lower fare against United.';
  if (missingArrivalAirport(record)) return state.arrivalCutoff
    ? queueReason(record, state) + '. Continue with manual review.'
    : 'What is the latest acceptable airport arrival? Verify it with the traveler or calendar, then record it above.';
  return queueReason(record, state) + '. Review the case evidence before selecting an action.';
}

async function getAI(record, state, details = {}) {
  try {
    const response = await fetch('/api/recommendation', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(12500),
      body: JSON.stringify({
        caseId: record.case_id, deadline: state.deadline, airportVerified: state.airportVerified,
        guidance: state.guidance, rules: state.rules, inventoryRecheck: state.inventoryRecheck,
        arrivalCutoff: state.arrivalCutoff, arrivalSource: state.arrivalSource, ...details,
      }),
    });
    return await response.json();
  } catch {
    return { source: 'rules' };
  }
}

function finishHandling() {
  if (!activeCase || openedAt == null) return;
  const saved = store.cases[activeCase.case_id] ?? {};
  const handlingMs = (saved.handlingMs ?? 0) + performance.now() - openedAt;
  updateCase(activeCase, { handlingMs });
  openedAt = null;
}

function refreshCase(record, focus) {
  renderCase(record);
  if (focus) app.querySelector(focus)?.focus();
  syncNav();
  updateTimers();
}

function renderCase(record) {
  const state = stateFor(record);
  const results = optionsFor(record, state);
  const best = results.find(item => item.status === 'Eligible');
  const bestId = best?.option.option_id;
  const ordered = best ? [best, ...results.filter(item => item !== best)] : results;
  const guidance = state.guidance;
  const canStage = !state.action && !state.closed && !state.outcome?.booked;
  document.title = `${record.case_id} · United Rebooking Desk`;
  app.innerHTML = `<a class="back" href="#">← Queue</a>
    <header class="case-header"><h1>${e(record.traveler.name)}</h1><p>${e(record.policy.company)} · ${record.case_id}</p></header>
    <section class="issue"><h2>${e(record.disruption_type)} · ${e(route(record))}</h2>
      <p>${e(commitment(record, state))}</p>${warnings(record, state)}${state.inventoryRecheck ? '<button class="secondary" id="verify-inventory" type="button">Confirm sample inventory rechecked</button>' : ''}</section>
    ${state.action || state.closed ? `<div class="recorded"><strong>${e(queueReason(record, state))}</strong>${timer(state.outcome?.booked ? null : state.action?.expiresAt)}
        ${holdExpired(state) ? '<button type="button" id="reopen" class="text-button">Return to review</button>' : ''}
        ${state.action ? '<a class="back" href="#/review">Review recorded actions</a>' : ''}</div>` : ''}
    ${state.draft?.needsReview ? '<p class="warning" role="status">The staged flight no longer meets the selected meeting time. Stage a new selection before sending.</p>' : ''}
    <section class="recommendation">
      <h2>${best ? `Recommendation · ${e(best.option.flights)}` : 'Decision support'}</h2>
      <p>${e(decisionSummary(record, state, best, results))}</p>
      <small>Based on case checks</small>
      <details class="follow-up"><summary>Ask a follow-up</summary>
        ${claudeEnabled ? `<form id="follow-up" class="inline-form">
          <label for="question">Question about this case</label>
          <input id="question" name="question" type="text" required maxlength="360" placeholder="For example, why did the nonstop fail?">
          <button class="secondary">Ask</button>
        </form><p id="follow-up-answer" role="status"></p>` : '<p>AI follow-ups are unavailable. Case checks and evidence are available above and below.</p>'}
      </details>
    </section>
    <section class="case-section"><h2>Compare flights</h2>
      ${ordered.length ? `<form id="stage-choice">
        ${optionTable(ordered.slice(0, 3), bestId, canStage)}
        ${ordered.length > 3 ? `<details class="evidence"><summary>Show ${countLabel(ordered.length - 3, 'more option')}</summary>${optionTable(ordered.slice(3), bestId, canStage)}</details>` : ''}
        ${canStage && results.some(actionType) ? `
          <div id="override" class="override" hidden>
            <label for="override-reason">Reason for override or exception</label>
            <textarea name="reason" id="override-reason" rows="2" maxlength="400"></textarea>
            <label class="checkbox"><input type="checkbox" name="savePreference"> Save reason as a traveler preference</label>
          </div>
          <div class="decision-bar"><p id="decision-label">${state.draft ? 'A decision is already staged. You can replace it.' : 'Select a flight to stage for review.'}</p>
            <button class="primary" type="submit" id="stage" disabled>Stage for review</button></div>
          <p class="form-error" role="alert"></p>` : ''}
      </form>` : '<p>No replacement flights in the inventory snapshot.</p>'}
    </section>
    ${canStage ? `<form id="guidance" class="guidance"><label for="guide-note"><strong>Traveler guidance</strong></label>
      <textarea id="guide-note" name="note" maxlength="400" rows="2" placeholder="For example, she can’t do connections.">${e(guidance?.text)}</textarea>
      <div class="guidance-controls">
        <label class="checkbox"><input type="checkbox" name="nonstop" ${guidance?.nonstopOnly ? 'checked' : ''}> Nonstop required</label>
        <label class="checkbox"><input type="checkbox" name="contextOnly" ${guidance && !guidance.nonstopOnly && !guidance.pending ? 'checked' : ''}> Use as context only</label>
        <label class="checkbox"><input type="checkbox" name="remember" ${store.preferences[record.traveler_id] ? 'checked' : ''}> Save preference</label>
        <button class="secondary">Apply guidance</button>
      </div>
      ${guidance?.pending ? '<p class="warning">Confirm whether this is a nonstop requirement or context only.</p>' : ''}
    </form>` : ''}
    ${evidence(record)}
    ${canStage ? `<details class="evidence"><summary>Close without action</summary><form id="close-case" class="inline-form">
      <label for="close-reason">Reason</label><input id="close-reason" name="reason" required maxlength="240" placeholder="For example, retime accepted">
      <button class="secondary">Mark no action</button></form></details>` : ''}`;

  app.querySelector('#follow-up')?.addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const question = new FormData(form).get('question').trim();
    if (!question) return;
    const answer = form.nextElementSibling;
    const button = form.querySelector('button');
    button.disabled = true;
    answer.textContent = 'Checking the current case…';
    const result = await getAI(record, state, { kind: 'followup', question });
    if (!form.isConnected) return;
    button.disabled = false;
    answer.textContent = result.source === 'claude'
      ? `AI explanation (Claude) · ${result.message}`
      : 'AI is unavailable. Use the case checks and evidence to continue.';
  });
  app.querySelector('#extract-policy')?.addEventListener('click', async event => {
    event.currentTarget.disabled = true;
    event.currentTarget.textContent = 'Drafting…';
    const result = await getAI(record, state, { kind: 'policy' });
    policyDrafts.set(record.company_id, result.source === 'claude' ? result : { message: 'Claude is unavailable. Review the original policy above.' });
    if (location.hash === '#/' + record.case_id) refreshCase(record, '#extract-policy');
  });
  app.querySelector('#sign-policy')?.addEventListener('submit', event => {
    event.preventDefault();
    const draft = policyDrafts.get(record.company_id);
    const rules = new FormData(event.target).getAll('rules').map(index => draft.rules[Number(index)]);
    if (!rules.length) { announce('Select at least one rule to sign off.'); return; }
    const merged = new Map([...state.rules, ...verifiedPolicyRules(record.policy, rules)].map(rule => [rule.field, rule]));
    store.policies[record.company_id] = [...merged.values()];
    save();
    refreshCase(record, '#extract-policy');
    announce('Selected policy rules signed off.');
  });
  app.querySelector('#deadline')?.addEventListener('change', event => {
    updateCase(record, changeMeetingTime(record, stateFor(record), event.currentTarget.value));
    refreshCase(record, '#deadline');
  });
  app.querySelector('#arrival-proof')?.addEventListener('submit', event => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const arrivalCutoff = fields.get('cutoff').replace('T', ' ');
    const arrivalSource = fields.get('source').trim();
    if (!validArrivalCutoff(arrivalCutoff) || !arrivalSource) {
      announce('Enter a valid local arrival time and its source.');
      return;
    }
    updateCase(record, { arrivalCutoff, arrivalSource });
    refreshCase(record, '#arrival-proof button');
  });
  app.querySelector('#verify-airport')?.addEventListener('change', event => {
    updateCase(record, { airportVerified: event.target.checked });
    refreshCase(record, '#verify-airport');
  });
  app.querySelector('#guidance')?.addEventListener('submit', event => {
    event.preventDefault();
    const fields = new FormData(event.target);
    const text = fields.get('note').trim();
    const contextOnly = fields.has('contextOnly');
    const nonstopOnly = fields.has('nonstop') || (!contextOnly && nonstopGuidance(text));
    const next = { text, nonstopOnly, pending: Boolean(text && !nonstopOnly && !contextOnly) };
    if (fields.has('remember')) store.preferences[record.traveler_id] = next;
    else delete store.preferences[record.traveler_id];
    updateCase(record, { guidance: next });
    refreshCase(record, '#guide-note');
    announce('Guidance applied. Options updated.');
  });
  app.querySelector('#close-case')?.addEventListener('submit', event => {
    event.preventDefault();
    const reason = new FormData(event.target).get('reason').trim();
    if (!reason) return;
    updateCase(record, { closed: reason, draft: null });
    queueTab = TABS[3];
    location.hash = '';
  });
  app.querySelector('#verify-inventory')?.addEventListener('click', () => {
    updateCase(record, { inventoryRecheck: false });
    refreshCase(record);
    announce('Sample inventory rechecked.');
  });
  app.querySelector('#reopen')?.addEventListener('click', () => {
    updateCase(record, { action: null, inventoryRecheck: true });
    refreshCase(record);
    announce('Hold expired. Verify replacement inventory before rebooking.');
  });
  bindStage(record, state, results, bestId);
}

function bindStage(record, state, results, bestId) {
  const form = app.querySelector('#stage-choice');
  const submit = form?.querySelector('#stage');
  if (!submit) return;
  const selected = () => results.find(item => item.option.option_id === new FormData(form).get('flight'));
  const update = () => {
    const choice = selected();
    const override = Boolean(choice && (choice.option.option_id !== bestId || actionType(choice) === 'approval'));
    form.querySelector('#override').hidden = !override;
    form.querySelector('#override-reason').required = override;
    submit.disabled = !choice;
    form.querySelector('#decision-label').textContent = choice ? `${choice.option.flights} · ${actionType(choice) === 'approval' ? 'Approver message' : 'Traveler message'}` : 'Select a flight to stage for review.';
  };
  form.onchange = update;
  update();
  form.onsubmit = event => {
    event.preventDefault();
    const fields = new FormData(form);
    const reason = fields.get('reason');
    const staged = stageDecision(record, stateFor(record), fields.get('flight'), { reason, recommendedId: bestId ?? '' });
    if (staged.error) { form.querySelector('.form-error').textContent = staged.error; return; }
    if (fields.has('savePreference') && staged.draft.override) {
      const prior = state.guidance?.text;
      store.preferences[record.traveler_id] = { text: [prior, reason].filter(Boolean).join(' · ').slice(0, 400), nonstopOnly: Boolean(state.guidance?.nonstopOnly), pending: false };
    }
    updateCase(record, { draft: staged.draft });
    reviewExclusions.delete(record.case_id);
    location.hash = '#/review';
  };
}

function metricsPanel() {
  const values = recordedMetrics(Object.values(store.cases));
  const ratio = (part, all) => all ? `${Math.round(part / all * 100)}% (${part}/${all})` : 'No observations';
  return `<details class="evidence"><summary>Demo metrics</summary><dl class="metrics">
    <div><dt>Recommendation acceptance</dt><dd>${ratio(values.accepted, values.recommended)}</dd></div>
    <div><dt>Overrides / exceptions</dt><dd>${values.overrides.length}</dd></div>
    <div><dt>Mean case handling time</dt><dd>${values.averageSeconds == null ? 'No observations' : `${values.averageSeconds}s of case time`}</dd></div>
    <div><dt>Audit errors</dt><dd>${ratio(values.auditErrors, values.audited)}</dd></div>
    <div><dt>Missed commitments</dt><dd>${ratio(values.missedCommitments, values.checkedCommitments)}</dd></div>
    <div><dt>Off-United share</dt><dd>${ratio(values.offUnited, values.booked)}</dd></div>
    </dl>${values.overrides.length ? `<p><strong>Override reasons</strong></p><ul>${values.overrides.map(reason => `<li>${e(reason)}</li>`).join('')}</ul>` : ''}
    <p class="muted">This browser’s simulation. Off-United share uses recorded bookings. Handling time uses time spent on the case screen.</p></details>`;
}

function recordedPanel() {
  const done = records.filter(record => stateFor(record).action);
  if (!done.length) return '';
  return `<section class="case-section"><h2>Recorded actions</h2>
    ${done.map(record => {
      const state = stateFor(record);
      const { action, outcome } = state;
      const option = record.options.find(item => item.option_id === action.optionId);
      const tri = (name, label, value) => `<label>${label}<select name="${name}">
        <option value="">Unrecorded</option><option value="yes" ${value === true ? 'selected' : ''}>Yes</option><option value="no" ${value === false ? 'selected' : ''}>No</option></select></label>`;
      return `<details class="sent-item" ${lastBatch.includes(record.case_id) ? 'open' : ''}>
        <summary>${e(record.traveler.name)} · ${e(option?.flights)} · ${e(queueReason(record, state))}</summary>
        <p class="muted">${e(action.recipient || 'Recipient')} · Simulated send ${timer(outcome?.booked ? null : action.expiresAt)}</p>
        <p class="sent-message">${e(action.message || 'No saved message.')}</p>
        <form class="outcome inline-form" data-outcome="${record.case_id}">
          <label>Booking outcome<select name="booked">
            <option value="">Unrecorded</option><option value="United" ${outcome?.booked === 'United' ? 'selected' : ''}>Booked on United</option>
            <option value="Other" ${outcome?.booked === 'Other' ? 'selected' : ''}>Booked off United</option></select></label>
          ${tri('missed', 'Missed commitment', outcome?.missed)}
          ${tri('auditError', 'Audit found an error', outcome?.auditError)}
          <button class="secondary">Save outcome</button><a class="back" href="#/${record.case_id}">Open case</a>
        </form>
      </details>`;
    }).join('')}</section>`;
}

function renderReview() {
  document.title = 'Review and send · United Rebooking Desk';
  const staged = records.filter(record => stateFor(record).draft);
  app.innerHTML = `<a class="back" href="#">← Queue</a><header class="case-header"><h1>Review and send</h1>
      <p>Approve traveler offers and approver requests in one pass.</p></header>
    ${lastBatch.length ? `<p class="recorded">${countLabel(lastBatch.length, 'simulated send')} recorded.</p>` : ''}
    ${staged.length ? `<div class="review-items">${staged.map(record => reviewItem(record)).join('')}</div>
      <div class="decision-bar"><p id="review-count"></p><button type="button" class="primary" id="send">Approve and simulate send</button></div>
      <p id="send-error" class="form-error" role="alert"></p>` : '<p class="empty">No staged decisions. Select ready cases in the queue or stage a flight from a case.</p>'}
    ${recordedPanel()}${metricsPanel()}`;

  app.querySelectorAll('[data-include]').forEach(input => {
    input.onchange = () => {
      reviewExclusions[input.checked ? 'delete' : 'add'](input.dataset.include);
      updateReviewCount(staged);
    };
  });
  app.querySelectorAll('[data-message]').forEach(input => {
    input.oninput = () => {
      const record = recordFor(input.dataset.message);
      updateCase(record, { draft: { ...stateFor(record).draft, message: input.value } });
      updateReviewCount(staged);
    };
  });
  app.querySelectorAll('[data-remove]').forEach(button => {
    button.onclick = () => { updateCase(recordFor(button.dataset.remove), { draft: null }); renderReview(); syncNav(); updateTimers(); };
  });
  app.querySelectorAll('[data-claude-draft]').forEach(button => {
    button.onclick = async () => {
      const record = recordFor(button.dataset.claudeDraft);
      const initial = stateFor(record);
      button.disabled = true;
      button.textContent = 'Drafting…';
      const result = await getAI(record, initial, { kind: 'message', optionId: initial.draft.optionId, action: initial.draft.type, reason: initial.draft.reason });
      const current = stateFor(record).draft;
      if (result.source === 'claude' && current?.stagedAt === initial.draft.stagedAt && current.message === initial.draft.message) {
        updateCase(record, { draft: { ...current, message: result.message } });
        announce('Claude draft ready for review.');
      } else announce(result.source === 'claude' ? 'Your updated draft was preserved.' : 'Claude is unavailable. Your draft was preserved.');
      if (location.hash === '#/review') { renderReview(); updateTimers(); }
    };
  });
  app.querySelectorAll('[data-outcome]').forEach(form => {
    form.onsubmit = event => {
      event.preventDefault();
      const fields = new FormData(form);
      const tri = name => fields.get(name) ? fields.get(name) === 'yes' : null;
      updateCase(recordFor(form.dataset.outcome), { outcome: {
        booked: fields.get('booked'), missed: tri('missed'), auditError: tri('auditError'),
      } });
      lastBatch = [form.dataset.outcome];
      renderReview();
      updateTimers();
      announce('Outcome saved.');
    };
  });
  app.querySelector('#send')?.addEventListener('click', () => sendBatch(staged));
  updateReviewCount(staged);
}

function reviewItem(record) {
  const state = stateFor(record);
  const { draft } = state;
  const option = record.options.find(item => item.option_id === draft.optionId);
  const error = reviewDraft(record, state).error;
  return `<article class="review-item">
    <div class="review-heading">
      <label class="checkbox"><input type="checkbox" data-include="${record.case_id}" ${reviewExclusions.has(record.case_id) ? '' : 'checked'}> <span><strong>${e(record.traveler.name)}</strong> · ${e(option?.flights)} · ${e(route(record))}</span></label>
      <a class="back" href="#/${record.case_id}">Open case</a>
    </div>
    <p class="muted">${e(draft.recipient)} · ${draft.type === 'hold' ? `Hold starts at send and lasts ${HOLD_HOURS}h` : 'Approval request · No hold while approval is pending'}</p>
    ${draft.reason ? `<p><strong>Agent reason:</strong> ${e(draft.reason)}</p>` : ''}
    ${error ? `<p class="warning" data-review-warning="${record.case_id}">${e(error)}</p>` : ''}
    <label class="sr-only" for="message-${record.case_id}">Message for ${e(record.traveler.name)}</label>
    <textarea id="message-${record.case_id}" data-message="${record.case_id}" rows="2" maxlength="800">${e(draft.message)}</textarea>
    <div class="review-controls">
      ${claudeEnabled ? `<button type="button" class="text-button" data-claude-draft="${record.case_id}">Draft with Claude</button>` : ''}
      <button type="button" class="text-button" data-remove="${record.case_id}">Remove</button>
    </div>
  </article>`;
}

function updateReviewCount(staged) {
  const node = app.querySelector('#review-count');
  if (!node) return;
  const selected = staged.filter(record => !reviewExclusions.has(record.case_id));
  const blocked = selected.filter(record => reviewDraft(record, stateFor(record)).error);
  node.textContent = `${countLabel(selected.length, 'decision')} selected${blocked.length ? ` · ${blocked.length} need review` : ''}`;
  app.querySelector('#send').disabled = !selected.length || Boolean(blocked.length);
}

function sendBatch(staged) {
  const now = Date.now();
  const selected = staged.filter(record => !reviewExclusions.has(record.case_id));
  const results = selected.map(record => ({ record, state: stateFor(record), result: confirmDraft(record, stateFor(record), now) }));
  if (!results.length) return;
  const blocked = results.find(item => item.result.error);
  if (blocked) { app.querySelector('#send-error').textContent = blocked.result.error; return; }
  for (const { record, state, result } of results) {
    const action = { ...result.action, handlingMs: state.handlingMs ?? null };
    const history = [...(state.history ?? []), action];
    store.cases[record.case_id] = { ...store.cases[record.case_id], action, history, draft: null, handlingMs: 0 };
  }
  save();
  lastBatch = selected.map(record => record.case_id);
  reviewExclusions.clear();
  renderReview();
  syncNav();
  updateTimers();
  window.scrollTo(0, 0);
  announce(`${countLabel(results.length, 'decision')} approved and recorded in simulation.`);
}

function navigate() {
  finishHandling();
  activeCase = records.find(item => location.hash === '#/' + item.case_id);
  openedAt = activeCase ? performance.now() : null;
  if (activeCase) renderCase(activeCase);
  else if (location.hash === '#/review') renderReview();
  else renderQueue();
  syncNav();
  updateTimers();
  window.scrollTo(0, 0);
}

try {
  const response = await fetch('/sample.json');
  if (!response.ok) throw new Error('Sample unavailable');
  records = prepareRecords(await response.json());
  window.addEventListener('hashchange', navigate);
  window.addEventListener('pagehide', finishHandling);
  document.querySelector('#reset').onclick = () => {
    openedAt = null;
    Object.assign(store, emptyStore());
    save();
    queueSelection.clear();
    reviewExclusions.clear();
    policyDrafts.clear();
    queueTab = TABS[0];
    query = '';
    lastBatch = [];
    if (location.hash) location.hash = '';
    else navigate();
    announce('Demo reset.');
  };
  navigate();
  setInterval(updateTimers, 20000);
  fetch('/api/assistant').then(response => response.json()).then(configuration => {
    claudeEnabled = configuration.enabled;
    if (activeCase) refreshCase(activeCase);
    else if (location.hash === '#/review') { renderReview(); updateTimers(); }
  }).catch(() => {});
} catch {
  app.innerHTML = '<p>Could not load the queue. Reload to try again.</p>';
}

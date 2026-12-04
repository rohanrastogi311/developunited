import { evaluate, GUIDE, queueStatus, SNAPSHOT, totalCost } from './decision.js';

const app = document.querySelector('#app');
const dialog = document.querySelector('#action-dialog');
const live = document.querySelector('#live');
const stateKey = 'united-rebooking-demo-v1';
const work = readWork();
const adviceByCase = new Map();
const pending = new Set();
let data;
let claudeEnabled = false;
let query = '';
let filter = 'All statuses';
let selectedOption = '';
const filters = ['All statuses', 'Ready for agent', 'Needs review', 'Awaiting traveler', 'Awaiting approval', 'Manual review'];

function readWork() {
  try {
    return JSON.parse(localStorage.getItem(stateKey)) ?? {};
  } catch {
    return {};
  }
}

function save() {
  localStorage.setItem(stateKey, JSON.stringify(work));
}

const e = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));

function date(value, includeTime = false, timeZone = 'UTC') {
  if (!value) return 'Unknown';
  const instant = new Date(timeZone === 'UTC' ? value.replace(' ', 'T') + 'Z' : value);
  if (Number.isNaN(instant.valueOf())) return value;
  const spec = { month: 'short', day: 'numeric', timeZone };
  if (includeTime) Object.assign(spec, { hour: 'numeric', minute: '2-digit' });
  return new Intl.DateTimeFormat('en-US', spec).format(instant);
}

function snapshotTime(hours) {
  return date(Date.parse(SNAPSHOT) + hours * 3600000, true, 'America/Los_Angeles') + ' PT';
}

function cost(value) {
  return value ? `${value < 0 ? '−' : '+'}$${Math.abs(value).toLocaleString('en-US')}` : '$0';
}

function stateFor(record) {
  return work[record.case_id] ?? {};
}

function affected(record) {
  return record.segments.filter(item => item.segment_status !== 'Confirmed');
}

function route(record) {
  const segments = affected(record);
  return segments.length ? `${segments[0].origin} → ${segments.at(-1).destination}` : 'See itinerary';
}

function queueIssue(record) {
  const state = stateFor(record);
  if (state.action?.type === 'hold') return `Simulated hold expires ${snapshotTime(36)}`;
  if (state.action?.type === 'approval') return 'Corporate approval pending';
  if (record.case_id === 'RB-1003' && state.airportVerified) return 'Alternate airport verified';
  if (record.case_id === 'RB-1009' && state.deadline) {
    return queueStatus(record, state) === 'Needs review' ? 'No flight meets confirmed deadline' : 'Meeting time confirmed';
  }
  if (GUIDE[record.case_id]) return GUIDE[record.case_id].queueReason;
  if (record.trip_group_id) return `Group of ${record.partySize} · Review together`;
  if (!record.options.length) return 'No replacement options in snapshot';
  return record.disruption_type === 'Cancelled' ? 'Verify replacement fit' : 'Verify schedule change';
}

function visibleRecords() {
  return data.cases.filter(record => {
    const fields = [record.traveler.name, record.policy.company, route(record), record.case_id];
    return (filter === 'All statuses' || filter === queueStatus(record, stateFor(record)))
      && fields.some(value => value.toLowerCase().includes(query.trim().toLowerCase()));
  }).sort((a, b) => Number(Boolean(GUIDE[b.case_id])) - Number(Boolean(GUIDE[a.case_id]))
    || Number(a.days_until_departure) - Number(b.days_until_departure));
}

function renderQueue() {
  document.title = 'Disruptions · United Rebooking Desk';
  app.innerHTML = `
    <div class="queue-top">
      <div><h1>Disruptions</h1><p>${data.cases.length} bookings · Nov 10, 2026 inventory snapshot</p></div>
    </div>
    <div class="queue-tools">
      <input type="search" id="search" aria-label="Search bookings" placeholder="Search traveler, route or case" value="${e(query)}">
      <select id="filter" aria-label="Filter by status">${filters.map(item => `<option ${item === filter ? 'selected' : ''}>${item}</option>`).join('')}</select>
    </div>
    <div id="queue-table"></div>`;
  document.querySelector('#search').oninput = event => { query = event.target.value; renderRows(); };
  document.querySelector('#filter').onchange = event => { filter = event.target.value; renderRows(); };
  renderRows();
}

function renderRows() {
  const rows = visibleRecords();
  document.querySelector('#queue-table').innerHTML = rows.length ? `
    <div class="table-wrap"><table class="queue-table">
      <thead><tr><th>Traveler</th><th>Trip</th><th>Departure</th><th>What needs attention</th><th>Status</th></tr></thead>
      <tbody>${rows.map(record => `<tr>
        <td><a class="case-link" href="#/${record.case_id}">${e(record.traveler.name)}</a><small>${e(record.policy.company)} · ${e(record.case_id)}</small></td>
        <td>${e(route(record))}</td>
        <td>${e(date(record.first_affected_departure))}</td>
        <td><strong>${e(record.disruption_type)}</strong><small>${e(queueIssue(record))}</small></td>
        <td>${e(queueStatus(record, stateFor(record)))}</td>
      </tr>`).join('')}</tbody>
    </table></div>` : '<p class="empty">No bookings match.</p>';
}

function resolveControls(record, state) {
  const timing = GUIDE[record.case_id]?.timing;
  if (timing) {
    return `<form id="timing" class="resolution">
      <label for="deadline">Confirm the meeting time</label>
      <div class="input-row"><select id="deadline" name="deadline" ${state.action ? 'disabled' : ''} required>
        <option value="">Choose a source</option>
        ${timing.map(item => `<option value="${e(item.value)}" ${state.deadline === item.value ? 'selected' : ''}>${e(date(item.value, true))} · ${e(item.source)}</option>`).join('')}
      </select>${state.action ? '' : '<button class="secondary" type="submit">Apply</button>'}</div>
    </form>`;
  }
  if (record.case_id === 'RB-1003') {
    return `<label class="resolution checkbox"><input id="verify-airport" type="checkbox" ${state.airportVerified ? 'checked' : ''} ${state.action ? 'disabled' : ''}> DCA airport and ground transfer verified for Arlington</label>`;
  }
  return '';
}

function commitmentText(record, state) {
  const timing = GUIDE[record.case_id]?.timing;
  if (timing && !state.deadline) return `${record.commitment} · The calendar and booking show different times.`;
  const constraint = record.commitment_constraint;
  const time = timing ? state.deadline : constraint === 'Depart after' ? record.commitment_end_local : record.commitment_start_local;
  if (!time) return `${record.commitment || 'Business commitment'} · No deadline recorded`;
  return `${record.commitment || 'Business commitment'} · ${constraint} ${date(time, true)}`;
}

function evidence(record) {
  return `<details class="evidence">
    <summary>Original itinerary, traveler preferences and source notes</summary>
    <div class="evidence-body">
      ${record.segments.map(item => `<p><strong>${e(item.flight)} · ${e(item.origin)} → ${e(item.destination)}</strong> · ${e(date(item.depart_local, true))} → ${e(date(item.arrive_local, true))} · ${e(item.segment_status)}</p>`).join('')}
      ${record.traveler.profile_notes ? `<p>${e(record.traveler.profile_notes)}</p>` : ''}
      ${record.traveler.nonstop_pref === 'Yes' ? '<p>Nonstop preferred.</p>' : ''}
      ${record.traveler.accessibility_needs ? `<p>${e(record.traveler.accessibility_needs)}</p>` : ''}
      ${record.commitment_source ? `<p>Commitment source: ${e(record.commitment_source)}</p>` : ''}
      ${record.agent_notes ? `<p>${e(record.agent_notes)}</p>` : ''}
    </div>
  </details>`;
}

function comparison(record, results, state) {
  const policy = GUIDE[record.case_id]?.policy;
  return `<section class="case-section" aria-labelledby="compare-title">
    <h2 id="compare-title">Compare options</h2>
    <details class="policy"><summary>Company policy${policy ? '' : ' · Review required'}</summary><p>${e(record.policy.policy_text || 'No company policy in the snapshot.')}</p></details>
    ${policy ? `<p class="policy-brief">${e(policy)}</p>` : ''}
    ${results.length ? `<div class="table-wrap"><table class="options">
      <thead><tr><th><span class="sr-only">Select</span></th><th>Flight</th><th>Local times</th><th>Seats</th><th>Trip cost change</th><th>Policy and issues</th></tr></thead>
      <tbody>${results.map(({ option, cost: amount, status, detail }) => {
        const selectable = !state.action && (status === 'Eligible' || status === 'Approval required');
        const id = option.option_id;
        return `<tr>
          <td>${selectable ? `<input type="radio" name="decision" value="${id}" aria-label="Select ${e(option.flights)}" ${selectedOption === id ? 'checked' : ''}>` : ''}</td>
          <td><strong>${e(option.flights)}</strong><small>${e(option.operating)} · ${e(option.cabin)}</small><small>${e(option.route)}</small></td>
          <td>${e(date(option.depart_local, true))}<small>Arrives ${e(date(option.arrive_local, true))}</small></td>
          <td>${e(option.seats_left || 'Unknown')}</td>
          <td>${e(cost(amount))}${option.other_cost_note ? `<small>${e(option.other_cost_note)}</small>` : ''}</td>
          <td><strong>${e(status === 'Eligible' ? 'In policy' : status)}</strong><small>${e(detail)}</small></td>
        </tr>`;
      }).join('')}</tbody>
    </table></div>` : '<p>No replacement flights in the inventory snapshot.</p>'}
  </section>`;
}

function adviceKey(record, state) {
  return JSON.stringify([record.case_id, state.deadline || '', Boolean(state.airportVerified)]);
}

function renderAdvice(record, state, results) {
  const node = app.querySelector('#advice');
  if (!node) return;
  const key = adviceKey(record, state);
  const advice = adviceByCase.get(key);
  const working = pending.has(key);
  const best = results.find(item => item.status === 'Eligible');
  const review = results.find(item => item.status === 'Verify airport');
  const recommended = advice?.source === 'claude' ? results.find(item => item.option.option_id === advice.optionId) : best;
  const message = advice?.source === 'claude' ? advice.message
    : best?.detail || review?.detail || queueIssue(record);
  node.innerHTML = `
    <div class="advice-line"><h2>Decision support</h2>
      ${claudeEnabled && advice?.source !== 'claude' ? `<button type="button" class="text-button" id="ask-claude" ${working ? 'disabled' : ''}>${working ? 'Asking Claude…' : 'Ask Claude'}</button>` : ''}
    </div>
    <p class="suggestion"><strong>${recommended ? `Consider ${e(recommended.option.flights)}.` : 'Review before selecting.'}</strong> ${e(message)}</p>
    <p class="source" role="status">${advice?.source === 'claude' ? 'Claude · Based on this case’s policy and options'
      : advice ? 'Claude unavailable · Showing case rules'
      : working ? 'Checking policy, inventory and timing with Claude…'
      : 'Based on case rules'}</p>`;
  node.querySelector('#ask-claude')?.addEventListener('click', () => askClaude(record, state, results));
}

async function askClaude(record, state, results) {
  const key = adviceKey(record, state);
  pending.add(key);
  renderAdvice(record, state, results);
  try {
    const response = await fetch('/api/recommendation', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ caseId: record.case_id, deadline: state.deadline, airportVerified: state.airportVerified }),
      signal: AbortSignal.timeout(10000),
    });
    adviceByCase.set(key, await response.json());
  } catch {
    adviceByCase.set(key, { source: 'rules' });
  } finally {
    pending.delete(key);
    if (location.hash === '#/' + record.case_id && key === adviceKey(record, stateFor(record)) && !stateFor(record).action) {
      renderAdvice(record, state, results);
    }
  }
}

function renderCase(record) {
  const state = stateFor(record);
  const results = evaluate(record, record.options, state, record.partySize);
  const segments = affected(record);
  document.title = `${record.case_id} · United Rebooking Desk`;
  app.innerHTML = `
    <a class="back" href="#">← Disruptions</a>
    <header class="case-header"><h1>${e(record.traveler.name)}</h1>
      <p>${e(record.policy.company)} · ${e(record.case_id)}${record.trip_group_id ? ` · ${record.partySize} travelers` : ''}</p></header>
    <section class="issue" aria-labelledby="issue-title">
      <h2 id="issue-title">${e(record.disruption_type)} · ${e(route(record))}</h2>
      <p>${e(segments.map(item => item.flight).join(' + '))} ${e(date(record.first_affected_departure, true))}</p>
      <p class="commitment">${e(commitmentText(record, state))}</p>
      ${resolveControls(record, state)}
    </section>
    ${state.action ? actionSummary(record, state.action) : ''}
    ${comparison(record, results, state)}
    ${state.action ? '' : `<section id="advice" class="advice"></section><div class="decision-bar">
        <p id="selection-label">${results.some(item => item.status === 'Eligible' || item.status === 'Approval required') ? 'Select a flight to continue.' : 'Resolve the open issue before selecting a flight.'}</p>
        <button id="continue" class="primary" type="button" disabled>Review selection</button></div>`}
    ${evidence(record)}`;

  if (!state.action) {
    renderAdvice(record, state, results);
    const next = document.querySelector('#continue');
    const updateSelection = () => {
      const selected = results.find(item => selectedOption === item.option.option_id);
      if (!selected) return;
      next.disabled = false;
      document.querySelector('#selection-label').textContent = `${selected.option.flights} · ${selected.status === 'Eligible' ? 'Simulated hold' : 'Approval request'}`;
    };
    app.querySelectorAll('input[name="decision"]').forEach(field => {
      field.onchange = () => { selectedOption = field.value; updateSelection(); };
    });
    next.onclick = () => {
      const result = results.find(item => item.option.option_id === selectedOption);
      if (result) openAction(record, result);
    };
    updateSelection();
  }
  app.querySelector('#timing')?.addEventListener('submit', event => {
    event.preventDefault();
    if (state.action) return;
    update(record, { ...state, deadline: new FormData(event.target).get('deadline') }, '#deadline');
  });
  app.querySelector('#verify-airport')?.addEventListener('change', event => {
    update(record, { ...state, airportVerified: event.target.checked }, '#verify-airport');
  });
}

function update(record, state, focus) {
  selectedOption = '';
  work[record.case_id] = state;
  save();
  renderCase(record);
  app.querySelector(focus)?.focus();
  live.textContent = state.action ? 'Decision recorded.' : 'Options updated.';
}

function actionSummary(record, action) {
  const option = record.options.find(item => item.option_id === action.optionId);
  if (!option) return '';
  return `<section class="recorded">
    <h2>${action.type === 'hold' ? 'Awaiting traveler' : 'Awaiting approval'}</h2>
    <p>${e(option.flights)} · ${e(option.operating)} · ${e(cost(totalCost(option)))}</p>
    <p>${action.type === 'hold' ? `Simulated hold expires ${e(snapshotTime(36))}. Follow up by ${e(snapshotTime(24))}.` : 'Simulated request recorded for the corporate travel manager.'}</p>
    ${action.note ? `<p>${e(action.note)}</p>` : ''}
    <a class="back" href="#">Back to queue</a>
  </section>`;
}

function openAction(record, result) {
  const { option, status, cost: amount } = result;
  const hold = status === 'Eligible';
  dialog.innerHTML = `<form id="confirm">
    <h2 id="dialog-title">${hold ? 'Confirm simulated hold' : 'Confirm approval request'}</h2>
    <p>${e(option.flights)} · ${e(option.route)} · ${e(cost(amount))}</p>
    <label for="note">Agent note (optional)</label>
    <textarea id="note" name="note" rows="2" maxlength="400"></textarea>
    <div class="dialog-buttons"><button class="secondary" type="button" id="cancel">Cancel</button>
    <button class="primary" type="submit">${hold ? 'Place hold' : 'Request approval'}</button></div>
  </form>`;
  dialog.querySelector('#cancel').onclick = () => dialog.close();
  dialog.querySelector('#confirm').onsubmit = event => {
    event.preventDefault();
    const state = stateFor(record);
    const current = evaluate(record, record.options, state, record.partySize).find(item => item.option.option_id === option.option_id);
    if (state.action || current?.status !== (hold ? 'Eligible' : 'Approval required')) return;
    const note = new FormData(event.target).get('note').trim();
    dialog.close();
    update(record, { ...state, action: { type: hold ? 'hold' : 'approval', optionId: option.option_id, note } }, '.recorded a');
    window.scrollTo(0, 0);
  };
  dialog.showModal();
}

function navigate() {
  const record = data.cases.find(item => location.hash === '#/' + item.case_id);
  selectedOption = '';
  if (record) renderCase(record);
  else renderQueue();
  window.scrollTo(0, 0);
}

try {
  const response = await fetch('/sample.json');
  if (!response.ok) throw new Error('Sample unavailable');
  data = await response.json();
  for (const record of data.cases) {
    record.traveler = data.travelers.find(item => item.traveler_id === record.traveler_id) ?? { name: 'Unknown traveler' };
    record.policy = data.policies.find(item => item.company_id === record.company_id) ?? { company: 'Unknown account' };
    record.options = data.options.filter(item => item.case_id === record.case_id);
    record.segments = data.segments.filter(item => item.case_id === record.case_id).sort((a, b) => Number(a.seq) - Number(b.seq));
    record.partySize = record.trip_group_id ? data.cases.filter(item => item.trip_group_id === record.trip_group_id).length : 1;
  }
  window.addEventListener('hashchange', navigate);
  document.querySelector('#reset').onclick = () => {
    for (const id of Object.keys(work)) delete work[id];
    adviceByCase.clear();
    save();
    filter = 'All statuses';
    query = '';
    if (location.hash) location.hash = '';
    navigate();
    live.textContent = 'Demo reset.';
  };
  navigate();
  fetch('/api/assistant').then(response => response.json()).then(config => {
    claudeEnabled = config.enabled;
    const record = data.cases.find(item => location.hash === '#/' + item.case_id);
    if (record) renderAdvice(record, stateFor(record), evaluate(record, record.options, stateFor(record), record.partySize));
  }).catch(() => {});
} catch (error) {
  console.error(error);
  app.innerHTML = '<p>Could not load the queue. Reload to try again.</p>';
}

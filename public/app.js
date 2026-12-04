import { evaluate, GUIDE, money, queueStatus, SNAPSHOT } from './decision.js';

const app = document.querySelector('#app');
const dialog = document.querySelector('#action-dialog');
const live = document.querySelector('#live');
const stateKey = 'united-rebooking-demo-v1';
const work = loadState();
let data;
let query = '';
let filter = 'All disruptions';

const paths = {
  arrow: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
  back: '<path d="M20 12H5m6 6-6-6 6-6"/>',
  search: '<circle cx="11" cy="11" r="6"/><path d="m16 16 4 4"/>',
  clock: '<circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/>',
  check: '<path d="m4 12 5 5L20 6"/>',
  warning: '<path d="M10.3 4.8 3.2 17a1.7 1.7 0 0 0 1.5 2.5h14.6a1.7 1.7 0 0 0 1.5-2.5L13.7 4.8a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4m0 3h.01"/>',
  sparkle: '<path d="M12 2v5m0 10v5M2 12h5m10 0h5M5 5l3 3m8 8 3 3m0-14-3 3m-8 8-3 3"/>',
  plane: '<path d="M17 21v-8l-5-5m0 0V3a1.5 1.5 0 0 1 3 0v4l6 6v2l-6-3v6l2 2v1l-4-1-4 1v-1l2-2v-6l-6 3v-2l7-5Z"/>',
};

const filters = ['All disruptions', 'Ready for agent', 'Needs review', 'Awaiting traveler', 'Awaiting approval', 'Manual review'];
const e = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const icon = name => `<svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">${paths[name]}</svg>`;

function loadState() {
  try {
    return JSON.parse(localStorage.getItem(stateKey)) ?? {};
  } catch {
    return {};
  }
}

function saveState() {
  localStorage.setItem(stateKey, JSON.stringify(work));
}

function localDate(value, includeTime = false) {
  if (!value) return 'Unknown';
  const date = new Date(value.replace(' ', 'T') + 'Z');
  if (Number.isNaN(date.valueOf())) return value;
  const day = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(date);
  return includeTime ? `${day} · ${clock(value)}` : day;
}

function clock(value) {
  const date = new Date(value.replace(' ', 'T') + 'Z');
  return new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }).format(date);
}

function relativeSnapshot(hours) {
  const date = new Date(Date.parse(SNAPSHOT) + hours * 60 * 60 * 1000);
  return new Intl.DateTimeFormat('en-US', {
    month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Los_Angeles',
  }).format(date) + ' PT';
}

function costLabel(value) {
  if (!value) return '$0';
  return `${value < 0 ? '−' : '+'}$${Math.abs(value).toLocaleString('en-US')}`;
}

function pill(label) {
  const tones = {
    'Ready for agent': 'green', 'Eligible': 'green', 'Awaiting traveler': 'blue', 'Awaiting approval': 'blue',
    'Needs review': 'amber', 'Verify airport': 'amber', 'Approval required': 'amber',
    'Outside policy': 'red', 'Misses commitment': 'red', 'Unavailable': 'red',
  };
  return `<span class="pill ${tones[label] || 'gray'}"><i></i>${e(label)}</span>`;
}

function originalRoute(record) {
  const affected = record.segments.filter(segment => segment.segment_status !== 'Confirmed');
  return affected.length ? `${affected[0].origin} → ${affected.at(-1).destination}` : 'See itinerary';
}

function queueReason(record) {
  const status = queueStatus(record, work[record.case_id]);
  if (status === 'Awaiting traveler') return 'Simulated hold in place';
  if (status === 'Awaiting approval') return 'Simulated approval pending';
  if (record.case_id === 'RB-1003' && work[record.case_id]?.airportVerified) return 'Alternative arrival airport verified';
  if (record.case_id === 'RB-1009' && work[record.case_id]?.deadline) {
    return status === 'Needs review' ? 'No replacement meets the selected deadline' : 'Meeting time confirmed by agent';
  }
  if (GUIDE[record.case_id]) return GUIDE[record.case_id].queueReason;
  if (record.trip_group_id) return `Group of ${record.partySize} · Review together`;
  if (!record.options.length) return 'No replacement options in snapshot';
  return record.disruption_type === 'Cancelled' ? 'Agent verification required' : 'Schedule change · Review itinerary';
}

function renderQueue() {
  const cancelled = data.cases.filter(row => row.disruption_type === 'Cancelled').length;
  const summaryLabels = ['Ready for agent', 'Needs review', 'Awaiting traveler'];
  const counts = Object.fromEntries(filters.map(label => [
    label, data.cases.filter(row => label === 'All disruptions' || queueStatus(row, work[row.case_id]) === label).length,
  ]));
  document.title = 'Disruption queue · Rebooking Desk';
  app.innerHTML = `
    <section class="queue-intro">
      <div class="eyebrow">CORPORATE TRAVEL OPERATIONS</div>
      <div class="intro-line"><div><h1>Disruption queue</h1><p>Review replacement flights and resolve upcoming travel disruptions.</p></div>
        <div class="snapshot">${icon('clock')}<div><b>Inventory snapshot</b><span>Nov 10, 2026 · 9:00 AM PT</span></div></div></div>
    </section>
    <section class="stats" aria-label="Queue totals">
      <button class="stat" data-filter="All disruptions"><span class="stat-icon navy">${icon('plane')}</span><span><b>${data.cases.length}</b><strong>All disruptions</strong><small>${cancelled} cancellations · ${data.cases.length - cancelled} schedule changes</small></span></button>
      ${summaryLabels.map((label, index) => `<button class="stat" data-filter="${label}"><span class="stat-icon ${['mint','gold','sky'][index]}">${icon(['check','warning','clock'][index])}</span><span><b>${counts[label]}</b><strong>${label}</strong><small>${['Policy and timing reviewed','Guided cases with open questions','Simulated holds awaiting a reply'][index]}</small></span></button>`).join('')}
    </section>
    <section class="queue panel" aria-labelledby="queue-title">
      <div class="queue-head"><div><h2 id="queue-title">Bookings</h2><p>Guided cases appear first. Open any record to see the workbook evidence.</p></div>
        <label class="search">${icon('search')}<input id="search" type="search" placeholder="Search traveler, route or case" aria-label="Search traveler, route or case" value="${e(query)}"></label></div>
      <div class="filters" role="group" aria-label="Filter by status">${filters.map(label => `<button type="button" class="filter ${filter === label ? 'active' : ''}" aria-pressed="${filter === label}" data-filter="${label}">${label} <span>${counts[label]}</span></button>`).join('')}</div>
      <div id="queue-table"></div>
    </section>`;
  app.querySelector('#search').addEventListener('input', event => {
    query = event.target.value;
    renderRows();
  });
  renderRows();
}

function renderRows() {
  const search = query.trim().toLowerCase();
  const records = data.cases.filter(row => {
    const status = queueStatus(row, work[row.case_id]);
    return (filter === 'All disruptions' || status === filter)
      && [row.traveler.name, row.policy.company, originalRoute(row), row.case_id].some(value => value.toLowerCase().includes(search));
  }).sort((a, b) => Number(Boolean(GUIDE[b.case_id])) - Number(Boolean(GUIDE[a.case_id]))
    || Number(Boolean(work[b.case_id]?.action)) - Number(Boolean(work[a.case_id]?.action))
    || Number(a.days_until_departure) - Number(b.days_until_departure));

  app.querySelector('#queue-table').innerHTML = records.length ? `
    <div class="table-scroll"><table>
      <thead><tr><th>Traveler</th><th>Affected trip</th><th>Departure</th><th>Next decision</th><th><span class="sr-only">Open</span></th></tr></thead>
      <tbody>${records.map(record => `<tr>
        <td><a class="traveler-link" href="#/${record.case_id}">${e(record.traveler.name)}</a><small>${e(record.policy.company)} · ${record.case_id}</small></td>
        <td><b>${e(originalRoute(record))}</b><small>${e(record.disruption_type)}</small></td>
        <td><b>${e(localDate(record.first_affected_departure))}</b><small>${Number(record.days_until_departure)} days away</small></td>
        <td>${pill(queueStatus(record, work[record.case_id]))}<small>${e(queueReason(record))}</small></td>
        <td><a class="open-case" href="#/${record.case_id}" aria-label="Open ${record.case_id}">${icon('arrow')}</a></td>
      </tr>`).join('')}</tbody>
    </table></div>` : '<p class="empty">No bookings match these filters.</p>';
}

function timeline(record, state) {
  if (!GUIDE[record.case_id]?.timing) {
    return `<div class="evidence-row"><b>${e(record.commitment || 'No commitment recorded')}</b>
      <span>${e(record.commitment_constraint)} ${e(localDate(record.commitment_constraint === 'Depart after' ? record.commitment_end_local : record.commitment_start_local, true))}</span>
      <small>${e([record.commitment_location, record.commitment_source].filter(Boolean).join(' · '))}</small></div>`;
  }
  return `<p class="callout">${icon('warning')} Two sources disagree. Confirm which deadline to use.</p>
    <form id="timing-form" class="timing">
      ${GUIDE[record.case_id].timing.map((item, index) => `
        <label class="source-option"><input type="radio" name="deadline" value="${item.value}" ${state.deadline === item.value ? 'checked' : ''} required>
        <span><b>${index ? 'Wed' : 'Tue'}, ${e(localDate(item.value, true))}</b><small>${e(item.source)}</small><small>${e(item.note)}</small></span></label>`).join('')}
      <button class="button secondary" type="submit">${state.deadline ? 'Update deadline' : 'Confirm deadline'}</button>
    </form>`;
}

function renderOption(result, featured, highlighted, state) {
  const { option, cost, status, detail } = result;
  const disabled = Boolean(state.action);
  return `<article class="option ${featured ? 'featured' : ''}">
    ${highlighted ? `<div class="recommend-tag">${icon('sparkle')} ${featured ? 'Recommended' : 'Best fare · verify airport'}</div>` : ''}
    <div class="option-main">
      <div class="option-carrier"><span class="carrier-icon ${option.network !== 'United' ? 'partner' : ''}">${icon('plane')}</span>
        <div><h3>${e(option.operating)}</h3><span>${e(option.flights)} · ${e(option.cabin)}</span></div>
      </div>
      ${pill(status)}
    </div>
    <div class="option-grid">
      <div><span>Route</span><b>${e(option.route)}</b><small>${Number(option.stops) ? `${e(option.stops)} stop${Number(option.stops) > 1 ? 's' : ''}` : 'Nonstop'} · ${e(option.seats_left || 'Unknown')} seats in snapshot</small></div>
      <div><span>Depart</span><b>${e(localDate(option.depart_local, true))}</b></div>
      <div><span>Arrive</span><b>${e(localDate(option.arrive_local, true))}</b></div>
      <div><span>Trip cost change</span><b class="${cost < 0 ? 'saving' : ''}">${e(costLabel(cost))}</b><small>${e(money(option.other_cost_usd) ? option.other_cost_note || 'Includes additional trip cost' : 'Fare difference')}</small></div>
    </div>
    <div class="option-foot"><p>${e(detail)}</p>
    ${!disabled && status === 'Eligible' ? `<button class="button ${featured ? 'primary' : 'secondary'}" data-action="hold" data-option="${option.option_id}">Review hold ${icon('arrow')}</button>` : ''}
    ${!disabled && status === 'Approval required' ? `<button class="button secondary" data-action="approval" data-option="${option.option_id}">Review approval</button>` : ''}
    </div>
  </article>`;
}

function renderAction(record, action) {
  const option = record.options.find(item => item.option_id === action.optionId);
  if (!option) return '';
  const hold = action.type === 'hold';
  return `<section class="recorded panel">
    <div class="recorded-title"><div class="stat-icon mint">${icon('check')}</div><div>
      <h2>${hold ? 'Simulated hold recorded' : 'Simulated approval request recorded'}</h2>
      <p>${e(option.operating)} · ${e(option.flights)} · ${e(option.route)}</p></div>
      ${pill(hold ? 'Awaiting traveler' : 'Awaiting approval')}
    </div>
    <div class="recorded-details">
      <div><span>${hold ? 'Follow up by' : 'Next owner'}</span><b>${e(hold ? relativeSnapshot(24) : 'Corporate travel manager')}</b></div>
      <div><span>${hold ? 'Hold expires' : 'Trip cost change'}</span><b>${e(hold ? relativeSnapshot(36) : costLabel(money(option.fare_difference_usd) + money(option.other_cost_usd)))}</b></div>
      <div><span>Agent note</span><b>${e(action.note || 'No note added')}</b></div>
    </div><p class="recorded-help">${hold ? 'If the traveler does not reply, follow up before expiry and recheck inventory before taking another action.' : 'Wait for a policy decision and recheck inventory before placing any hold.'}</p>
    <a href="#" class="button primary">Back to queue ${icon('arrow')}</a>
  </section>`;
}

function renderCase(record) {
  const state = work[record.case_id] ?? {};
  const guide = GUIDE[record.case_id];
  const options = evaluate(record, record.options, state, record.partySize);
  const winner = options.find(result => result.status === 'Eligible' || result.status === 'Verify airport');
  document.title = `${record.case_id} · Rebooking Desk`;
  app.innerHTML = `
    <a href="#" class="back-link">${icon('back')} Disruption queue</a>
    <div class="case-title"><div><div class="eyebrow">${record.case_id} · ${e(record.disruption_type)}</div>
      <h1>${e(record.traveler.name)}</h1><p>${e(record.policy.company)} <span class="separator">·</span> ${e(originalRoute(record))}${record.trip_group_id ? ` <span class="separator">·</span> Group of ${record.partySize}` : ''}</p></div>
      ${pill(queueStatus(record, state))}</div>
    ${state.action ? renderAction(record, state.action) : ''}
    <div class="case-layout">
      <div class="results">
        <section class="decision-banner">
          <span class="decision-icon">${icon(guide ? 'sparkle' : 'warning')}</span>
          <div><h2>${guide ? 'Decision support' : 'Manual review'}</h2>
          <p>${e(guide ? queueReason(record) : 'Inspect the sample evidence and options. Agent action is available in the three guided cases.')}</p></div>
          ${guide ? '<span class="prepared">Prepared AI evidence</span>' : ''}
        </section>
        <div class="list-head"><h2>Replacement options <span>${options.length}</span></h2><span>Times local to each airport</span></div>
        ${options.map(result => renderOption(result, winner === result && result.status === 'Eligible', winner === result, state)).join('') || '<p class="empty panel">No replacement options in this inventory snapshot.</p>'}
      </div>
      <aside class="evidence" aria-label="Case evidence">
        <section class="panel evidence-panel"><h2>Business commitment</h2>${timeline(record, state)}
          ${record.case_id === 'RB-1003' ? `<label class="verify"><input id="verify-airport" type="checkbox" ${state.airportVerified ? 'checked' : ''} ${state.action ? 'disabled' : ''}> <span>DCA arrival and ground transfer verified for Arlington</span></label>` : ''}</section>
        <section class="panel evidence-panel"><h2>Corporate policy</h2><small>${e(record.policy.company)} · ${e(record.policy.policy_last_updated)}</small>
          ${guide ? `<blockquote>“${e(guide.policy)}”</blockquote>` : ''}
          <details><summary>View full policy text</summary><p>${e(record.policy.policy_text)}</p></details></section>
        <section class="panel evidence-panel"><h2>Original itinerary</h2>
          ${record.segments.map(segment => `<div class="segment"><b>${e(segment.origin)} → ${e(segment.destination)}</b><span>${e(segment.flight)} · ${e(segment.segment_status)}</span><small>${e(localDate(segment.depart_local, true))} → ${e(localDate(segment.arrive_local, true))}</small></div>`).join('') || '<p>No itinerary segments in snapshot.</p>'}</section>
        <section class="panel evidence-panel"><h2>Traveler profile</h2>
          <p>${e(record.traveler.profile_notes || (record.traveler.nonstop_pref === 'Yes' ? 'Nonstop preferred.' : 'No preference note in the profile.'))}</p>
          ${record.traveler.accessibility_needs ? `<p>${e(record.traveler.accessibility_needs)}</p>` : ''}
          ${record.traveler.prefs_last_updated ? `<small>Profile updated ${e(record.traveler.prefs_last_updated)}</small>` : ''}</section>
      </aside>
    </div>`;

  app.querySelector('#timing-form')?.addEventListener('submit', event => {
    event.preventDefault();
    if (state.action) return;
    const deadline = new FormData(event.target).get('deadline');
    work[record.case_id] = { ...state, deadline };
    updateCase(record, 'Deadline confirmed. Replacement options updated.', '.list-head');
  });
  if (state.action) app.querySelectorAll('#timing-form input, #timing-form button').forEach(field => { field.disabled = true; });
  app.querySelector('#verify-airport')?.addEventListener('change', event => {
    work[record.case_id] = { ...state, airportVerified: event.target.checked };
    updateCase(record, 'Airport verification updated.', '#verify-airport');
  });
  app.querySelectorAll('[data-option]').forEach(button => button.addEventListener('click', () => {
    const result = options.find(row => row.option.option_id === button.dataset.option);
    openAction(record, result, button.dataset.action);
  }));
}

function updateCase(record, announcement, focusTarget) {
  saveState();
  renderCase(record);
  live.textContent = announcement;
  const target = app.querySelector(focusTarget);
  if (target) {
    if (!target.matches('input, button, a')) target.tabIndex = -1;
    target.focus({ preventScroll: true });
  }
}

function openAction(record, result, type) {
  const hold = type === 'hold';
  const { option, cost } = result;
  dialog.innerHTML = `<form id="confirm-form">
    <div class="eyebrow">SIMULATED ACTION</div>
    <h2>${hold ? 'Review seat hold' : 'Review approval request'}</h2>
    <p>${e(option.operating)} · ${e(option.flights)} · ${e(option.route)}</p>
    <div class="dialog-details"><div><span>${hold ? 'Hold expires' : 'Review owner'}</span><b>${e(hold ? relativeSnapshot(36) : 'Corporate travel manager')}</b></div>
      <div><span>Trip cost change</span><b>${e(costLabel(cost))}</b></div></div>
    <label class="note">Agent note <span>(optional)</span><textarea name="note" rows="3" maxlength="400" placeholder="Add context for follow-up"></textarea></label>
    <p class="dialog-footnote">${hold ? 'Records a demo hold and moves this case to Awaiting traveler.' : 'Moves this case to Awaiting approval without holding a seat.'}</p>
    <div class="dialog-buttons"><button type="button" class="button secondary" id="close-dialog">Cancel</button>
      <button type="submit" class="button primary">${hold ? 'Place simulated hold' : 'Record approval request'}</button></div>
    </form>`;
  dialog.querySelector('#close-dialog').onclick = () => dialog.close();
  dialog.querySelector('#confirm-form').onsubmit = event => {
    event.preventDefault();
    const state = work[record.case_id] ?? {};
    const current = evaluate(record, record.options, state, record.partySize).find(item => item.option.option_id === option.option_id);
    if (state.action || current?.status !== (hold ? 'Eligible' : 'Approval required')) return;
    const note = new FormData(event.target).get('note').trim();
    work[record.case_id] = { ...state, action: { type, optionId: option.option_id, note } };
    dialog.close();
    updateCase(record, 'Simulated action recorded.', '.recorded');
    window.scrollTo(0, 0);
  };
  dialog.showModal();
}

function navigate() {
  const record = data.cases.find(item => location.hash === '#/' + item.case_id);
  if (record) renderCase(record);
  else renderQueue();
  window.scrollTo(0, 0);
}

app.addEventListener('click', event => {
  const button = event.target.closest('[data-filter]');
  if (!button) return;
  filter = button.dataset.filter;
  renderQueue();
  app.querySelector(`.filter[data-filter="${filter}"]`)?.focus();
});

document.querySelector('#reset').addEventListener('click', () => {
  for (const id of Object.keys(work)) delete work[id];
  saveState();
  filter = 'All disruptions';
  query = '';
  if (location.hash && location.hash !== '#') location.hash = '';
  else navigate();
  live.textContent = 'Demo reset.';
});

try {
  const response = await fetch('/sample.json');
  if (!response.ok) throw new Error(`Sample HTTP ${response.status}`);
  data = await response.json();
  const travelers = new Map(data.travelers.map(item => [item.traveler_id, item]));
  const policies = new Map(data.policies.map(item => [item.company_id, item]));
  for (const record of data.cases) {
    record.traveler = travelers.get(record.traveler_id) ?? { name: 'Unknown traveler' };
    record.policy = policies.get(record.company_id) ?? { company: 'Unknown account' };
    record.options = data.options.filter(item => item.case_id === record.case_id);
    record.segments = data.segments.filter(item => item.case_id === record.case_id).sort((a, b) => Number(a.seq) - Number(b.seq));
    record.partySize = record.trip_group_id ? data.cases.filter(item => item.trip_group_id === record.trip_group_id).length : 1;
  }
  window.addEventListener('hashchange', navigate);
  navigate();
} catch (error) {
  console.error(error);
  app.innerHTML = '<p class="empty panel">Could not load the sample queue. Reload the page to try again.</p>';
}

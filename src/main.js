import './styles.css';

const STORAGE_KEY = 'bethel-sda-records';
const SESSION_KEY = 'bethel-sda-session';
const SESSION_ACTIVITY_KEY = 'bethel-sda-last-activity';
const INACTIVITY_TIMEOUT = 60 * 60 * 1000;
const FAMILY_NAMES = ['Shepherds', 'Apostles', 'Prophets', 'Kings', 'Disciples', 'Children', 'Visitor'];
let inactivityTimer;
let lastActivityWrite = 0;

const localRecords = loadLocal();

const state = {
  view: 'overview',
  query: '',
  members: localRecords.members,
  attendance: localRecords.attendance,
  families: [...FAMILY_NAMES],
  today: new Date().toISOString().slice(0, 10),
  loading: false,
  reportFilters: {
    from: '',
    to: '',
    sabbathDate: new Date().toISOString().slice(0, 10),
    mode: 'attendance',
    gender: '',
    family: '',
    detail: '',
    name: ''
  },
  recordFilters: {
    name: '',
    gender: '',
    family: '',
    detail: '',
    category: '',
    marriedGroup: '',
    className: ''
  }
};

function loadLocal() {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY));
    return {
      members: Array.isArray(stored?.members) ? stored.members : [],
      attendance: Array.isArray(stored?.attendance) ? stored.attendance : []
    };
  } catch {
    return { members: [], attendance: [] };
  }
}

function saveLocal() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ members: state.members, attendance: state.attendance }));
}

function clearInactivityMonitor() {
  window.clearTimeout(inactivityTimer);
  inactivityTimer = undefined;
}

function scheduleInactivityCheck() {
  clearInactivityMonitor();
  if (localStorage.getItem(SESSION_KEY) !== 'authenticated') return;
  const lastActivity = Number(localStorage.getItem(SESSION_ACTIVITY_KEY)) || Date.now();
  const remaining = Math.max(0, INACTIVITY_TIMEOUT - (Date.now() - lastActivity));
  inactivityTimer = window.setTimeout(() => {
    if (Date.now() - (Number(localStorage.getItem(SESSION_ACTIVITY_KEY)) || 0) >= INACTIVITY_TIMEOUT) {
      endSession('Your session expired after one hour of inactivity. Please log in again.');
    } else {
      scheduleInactivityCheck();
    }
  }, remaining);
}

function recordActivity() {
  if (localStorage.getItem(SESSION_KEY) !== 'authenticated') return;
  const now = Date.now();
  if (now - lastActivityWrite < 5000) return;
  lastActivityWrite = now;
  localStorage.setItem(SESSION_ACTIVITY_KEY, String(now));
  scheduleInactivityCheck();
}

function startInactivityMonitor() {
  lastActivityWrite = Date.now();
  localStorage.setItem(SESSION_ACTIVITY_KEY, String(lastActivityWrite));
  scheduleInactivityCheck();
}

function endSession(message = '') {
  clearInactivityMonitor();
  localStorage.removeItem(SESSION_KEY);
  localStorage.removeItem(SESSION_ACTIVITY_KEY);
  state.view = 'overview';
  state.query = '';
  renderLogin(message);
}

['click', 'keydown', 'mousemove', 'scroll', 'touchstart'].forEach((eventName) => {
  window.addEventListener(eventName, recordActivity, { passive: true });
});
window.addEventListener('storage', (event) => {
  if (event.key === SESSION_ACTIVITY_KEY) scheduleInactivityCheck();
});

function todayLabel() {
  return new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(`${state.today}T12:00:00`));
}

function esc(value = '') {
  return String(value).replace(/[&<>'"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[char]));
}


async function apiRequest(path, options = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  const [route, query] = path.split('?', 2);
  const url = `/api${route}.php${query ? `?${query}` : ''}`;

  try {
    const response = await fetch(url, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {})
      },
      credentials: 'same-origin',
      signal: controller.signal
    });

    const contentType = response.headers.get('content-type') || '';
    if (response.status !== 204 && !contentType.includes('application/json')) {
      throw new Error(
        'The API returned a non-JSON response. Restart Vite to load its API proxy and run `npm run server`.'
      );
    }

    let body;
    try {
      body = await response.json();
    } catch {
      body = null;
    }

    if (!response.ok) {
      if (body === null) {
        throw new Error(
          `The API returned an invalid response (HTTP ${response.status}). Check that the PHP API server is running.`
        );
      }
      throw new Error(
        body?.error || `Request failed with status ${response.status}.`
      );
    }

    if (response.status === 204) return null;
    if (body === null) {
      throw new Error('The API returned an empty or invalid response. Check that the PHP API server is running.');
    }

    return body;
  } catch (error) {
    if (error.name === 'AbortError') {
      throw new Error('The server took too long to respond. Please try again.');
    }

    if (error instanceof TypeError) {
      throw new Error(
        'Could not reach the server. Check your internet connection and try again.'
      );
    }

    throw error;
  } finally {
    clearTimeout(timeout);
  }
}


function filteredMembers() {
  const query = state.query.trim().toLowerCase();
  return state.members.filter((member) => !query || [member.name, member.id, member.family, member.phone].some((field) => field.toLowerCase().includes(query)));
}

function isCheckedIn(memberId, date = state.today) {
  return state.attendance.some((entry) => entry.memberId === memberId && entry.date === date);
}

function arrivalTime(memberId, date = state.today) {
  const entry = state.attendance.find((item) => item.memberId === memberId && item.date === date);
  if (!entry?.checkedInAt) return '';
  return formatArrival(entry.checkedInAt);
}

function formatArrival(value) {
  return new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}

function stats() {
  return {
    total: state.members.length,
    visitors: state.members.filter((member) => member.category === 'Visitor').length,
    youth: state.members.filter((member) => member.maritalStatus === 'Youth').length,
    children: state.members.filter((member) => ['Child', 'Children'].includes(member.maritalStatus)).length,
    present: state.attendance.filter((entry) => entry.date === state.today).length
  };
}


function reportRows() {
  const filters = state.reportFilters;
  const nameQuery = String(filters.name || '').trim().toLowerCase();

  // Match attendance records to members using string IDs.
  // Accept both camelCase and snake_case API field names.
  const membersById = new Map(
    state.members.map((member) => [
      String(member.id ?? '').trim(),
      {
        ...member,
        id: String(member.id ?? ''),
        name: String(member.name ?? ''),
        gender: String(member.gender ?? ''),
        family: String(member.family ?? ''),
        maritalStatus: String(
          member.maritalStatus ?? member.marital_status ?? ''
        ),
        className: String(member.className ?? member.class_name ?? '')
      }
    ])
  );

  const attendanceRows = state.attendance
    .map((entry) => {
      const memberId = String(
        entry.memberId ?? entry.member_id ?? ''
      ).trim();

      const date = String(
        entry.date ?? entry.attendance_date ?? ''
      ).slice(0, 10);

      const checkedInAt =
        entry.checkedInAt ?? entry.checked_in_at ?? '';

      return {
        entry: { ...entry, memberId, date, checkedInAt },
        member: membersById.get(memberId)
      };
    });

  const rows = filters.mode === 'absentees'
    ? [...membersById.values()]
        .filter((member) => !attendanceRows.some(({ entry }) =>
      entry.memberId === member.id &&
      entry.date === filters.sabbathDate &&
      String(entry.status || 'Present').toLowerCase() === 'present'
        ))
        .map((member) => ({
          entry: { memberId: member.id, date: filters.sabbathDate, status: 'Absent', checkedInAt: '' },
          member
        }))
    : attendanceRows;

  return rows
    .filter(({ entry, member }) => {
      if (!member || !entry.date) return false;

      // Date range
      if (filters.mode !== 'absentees') {
        if (filters.from && entry.date < filters.from) return false;
        if (filters.to && entry.date > filters.to) return false;
      }

      // Gender
      if (
        filters.gender &&
        member.gender.toLowerCase() !== filters.gender.toLowerCase()
      ) {
        return false;
      }

      // Family
      if (
        filters.family &&
        member.family.toLowerCase() !== filters.family.toLowerCase()
      ) {
        return false;
      }

      // Life stage / detail
      if (
        filters.detail &&
        member.maritalStatus.toLowerCase() !== filters.detail.toLowerCase()
      ) {
        return false;
      }

      // Person name or member ID
      if (
        nameQuery &&
        ![member.name, member.id].some((value) =>
          value.toLowerCase().includes(nameQuery)
        )
      ) {
        return false;
      }

      return true;
    })
    .sort((a, b) => {
      const dateA = `${a.entry.date} ${a.entry.checkedInAt || ''}`;
      const dateB = `${b.entry.date} ${b.entry.checkedInAt || ''}`;
      return dateB.localeCompare(dateA);
    });
}


async function hydrateFromDatabase() {
  const [members, attendance, families] = await Promise.all([
    apiRequest('/members'),
    apiRequest('/attendance'),
    apiRequest('/families')
  ]);
  if (!Array.isArray(members) || !Array.isArray(attendance) || !Array.isArray(families)) {
    throw new Error('The API returned invalid member, attendance, or family data. Check the PHP API server.');
  }

  state.members = members;
  state.attendance = attendance;
  state.families = families;
  saveLocal();
}

async function createAttendance(entry) {
  await apiRequest('/attendance', { method: 'POST', body: JSON.stringify(entry) });
}

function shell(content) {
  return `
    <div class="app-shell">
      <aside class="sidebar">
        <div class="brand"><span class="brand-mark">B</span><div><strong>BETHEL SDA</strong><small>Church database</small></div></div>
        <div class="side-label">Workspace</div>
        <nav class="nav-list" aria-label="Main navigation">
          ${navItem('overview', 'Overview', '◼')}
          ${navItem('check-in', 'Check in', '✓')}
          ${navItem('members', 'Members', '♙')}
          ${navItem('attendance', 'Attendance', '▤')}
          ${navItem('reports', 'Reports', '▥')}
          ${navItem('records', 'Records', '▤')}
          ${navItem('settings', 'Settings', '⚙')}
        </nav>
        <div class="sidebar-bottom"><div class="location"><span class="status-dot"></span><div><strong>Live workspace</strong><small>Connected to MySQL</small></div></div><button class="logout-button" type="button" data-action="logout">Log out</button></div>
      </aside>
      <main class="main-content">
        <header class="topbar"><div class="mobile-brand">BETHEL SDA</div><div class="date-context">${todayLabel()}</div><div class="user-pill"><span class="avatar">B</span><span><strong>BETHEL</strong><small>Administrator</small></span></div></header>
        <div class="page-content">${content}</div>
      </main>
    </div>`;
}

function navItem(view, label, icon) { return `<button class="nav-item ${state.view === view ? 'active' : ''}" data-view="${view}"><span>${icon}</span>${label}</button>`; }
function statCard(label, value, note) { return `<div class="stat-card"><div class="stat-top"><span>${label}</span></div><strong>${value}</strong><small>${note}</small></div>`; }

function overview() {
  const s = stats();
  const familyCounts = state.members.reduce((counts, member) => {
    const family = member.family;
    if (!state.families.includes(family)) return counts;
    counts[family] = (counts[family] || 0) + 1;
    return counts;
  }, Object.fromEntries(state.families.map((family) => [family, 0])));
  const families = state.families.map((family) => [family, familyCounts[family] || 0]);
  return shell(`<section class="page-heading"><div>
   
    <h1>Welcome Back.</h1>
    <p class="subheading">over view</p>
    </div><button class="primary-button" data-view="check-in"><span>+</span> Start check-in</button>
    </section>
    <section class="stats-grid">${statCard('Total people', s.total, 'Registered in database')}${statCard('Present today', s.present, `${s.present ? 'Attendance recorded' : 'Ready for check-in'}`)}${statCard('Visitors', s.visitors, '')}${statCard('Youth & children', s.youth + s.children, `${s.youth} youth · ${s.children} children`)}</section>
    <div class="content-grid"><section class="panel attendance-panel"><div class="panel-heading"><div><p class="eyebrow">Today at Bethel</p><h2>Attendance Summary</h2></div><button class="text-button" data-view="attendance">View history →</button></div><div class="attendance-visual"><div class="ring" style="--progress:${s.total ? Math.round((s.present / s.total) * 100) : 0}%"><div><strong>${s.present}</strong><small>of ${s.total} present</small></div></div><div class="legend"><div><span class="legend-dot present"></span><span>Present</span><strong>${s.present}</strong></div><div><span class="legend-dot remaining"></span><span>Not checked in</span><strong>${Math.max(0, s.total - s.present)}</strong></div><button class="outline-button" data-view="check-in">Open check-in</button></div></div></section><section class="panel"><div class="panel-heading"><div><p class="eyebrow">People by family</p><h2>Church family</h2></div><button class="icon-button" data-view="members" title="View all members">→</button></div><div class="family-list">${families.map(([family, count]) => `<div class="family-row"><span class="family-name">${esc(family)}</span><strong>${count}</strong><small>${count === 1 ? 'person' : 'people'}</small></div>`).join('') || emptyState('No people added yet.')}</div></section></div>`);
}

function memberRow(member) { return `<div class="member-row"><span class="person-avatar ${member.category === 'Visitor' ? 'visitor' : ''}">${esc(member.name.charAt(0))}</span><div class="member-info"><strong>${esc(member.name)}</strong><small>${esc(member.id)} · ${esc(member.family || 'No family listed')}</small></div><span class="category-tag ${member.category.toLowerCase()}">${esc(member.category)}</span></div>`; }
function emptyState(text) { return `<div class="empty-state"><span>◎</span><p>${text}</p></div>`; }

function checkIn() {
  const visible = filteredMembers();
  return shell(`<section class="page-heading compact"><div><p class="eyebrow">${todayLabel()}</p><h1>Check-Me-in</h1></div><button class="secondary-button" data-view="members">+ New person</button></section><section class="panel checkin-panel"><div class="checkin-toolbar"><label class="search-box"><span>⌕</span><input data-search placeholder="Search name, ID, family, or phone" value="${esc(state.query)}" autofocus /></label><span class="results-count">${visible.length} people</span></div><div class="checkin-list">${visible.map((member) => `<div class="checkin-row"><div class="member-row">${memberRow(member)}</div>${isCheckedIn(member.id) ? `<small class="arrival-time">Arrived ${esc(arrivalTime(member.id))}</small>` : ''}<button class="check-button ${isCheckedIn(member.id) ? 'checked' : ''}" data-checkin="${esc(member.id)}">${isCheckedIn(member.id) ? 'Undo check-in' : 'CHECK ME IN'}</button></div>`).join('') || emptyState('No matching person. Add them as a new member or visitor.')}</div></section>`);
}

function members() {
  return shell(`<section class="page-heading compact"><div><p class="eyebrow"></p><h1>Members & visitors</h1>
  
    </div><button class="primary-button" data-action="show-form"><span>+</span> Add person</button></section><section class="panel"><div class="table-toolbar"><label class="search-box"><span>⌕</span><input data-search placeholder="Search the directory" value="${esc(state.query)}" /></label><span class="results-count">${state.members.length} total records</span></div><div class="table-wrap"><table><thead><tr><th>Person</th><th>Category</th><th>Gender</th><th>Family</th><th>Marital status</th><th>Phone</th></tr></thead><tbody>${filteredMembers().map((member) => `<tr><td><div class="table-person"><span class="person-avatar">${esc(member.name.charAt(0))}</span><div><strong>${esc(member.name)}</strong><small>${esc(member.id)}</small></div></div></td><td><span class="category-tag ${member.category.toLowerCase()}">${esc(member.category)}</span></td><td>${esc(member.gender)}</td><td>${esc(member.family || '—')}</td><td>${esc(member.maritalStatus)}</td><td>${esc(member.phone || '—')}</td></tr>`).join('') || `<tr><td colspan="6">${emptyState('No people found.')}</td></tr>`}</tbody></table></div></section>`);
}

function attendance() {
  const dates = [...new Set([state.today, ...state.attendance.map((entry) => entry.date)])].sort().reverse();
  return shell(`<section class="page-heading compact"><div><p class="eyebrow"></p><h1>Attendance history</h1><p class="subheading"></p></div><label class="date-picker"> <input type="date" data-date value="${state.today}" /></label></section><section class="panel"><div class="panel-heading"><div><p class="eyebrow">${todayLabel()}</p><h2>${stats().present} people present</h2></div><button class="text-button" data-view="check-in">Take attendance →</button></div><div class="attendance-table">${state.members.map((member) => `<div class="history-row"><div class="member-row">${memberRow(member)}</div><span class="history-status ${isCheckedIn(member.id) ? 'is-present' : ''}">${isCheckedIn(member.id) ? `Present · ${esc(arrivalTime(member.id))}` : 'Not recorded'}</span></div>`).join('')}</div></section><section class="panel history-summary"><div class="panel-heading"><div><p class="eyebrow"></p><h2>Attendance log</h2></div></div><div class="date-chips">${dates.map((date) => `<button class="date-chip ${date === state.today ? 'selected' : ''}" data-date-chip="${date}"><strong>${new Date(`${date}T12:00:00`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}</strong><small>${state.attendance.filter((entry) => entry.date === date).length} present</small></button>`).join('')}</div></section>`);
}

function reports() {
  const s = stats();
  const memberCount = state.members.filter((member) => member.category === 'Member').length;
  const filters = state.reportFilters;
  const rows = reportRows();
  const uniquePeople = new Map(
  rows.map(({ member }) => [member.id, member])
);

const uniqueFemales = [...uniquePeople.values()]
  .filter((member) => member.gender === 'Female').length;

const uniqueMales = [...uniquePeople.values()]
  .filter((member) => member.gender === 'Male').length;

  
  const familyOptions = state.families.map((family) => `
  <option value="${esc(family)}"
    ${filters.family === family ? 'selected' : ''}>
    ${esc(family)}
  </option>
`).join('');

  const details = ['Children', 'Ambassadors', 'Young adults', 'Married', 'Not Married'];
  return shell(`<section class="page-heading compact"><div><p class="eyebrow"></p><h1>Church reports</h1><p class="subheading"></p></div></section><section class="report-grid"><div class="report-feature"><p class="eyebrow">${filters.mode === 'absentees' ? 'People absent' : 'Filtered attendance'}</p><strong>${rows.length}</strong><small></small></div><div class="report-card"><strong>${new Set(rows.map(({ member }) => member.id)).size}</strong><span>People reported</span><small></small></div><div class="report-card"><strong>${uniqueFemales}</strong><span>Female ${filters.mode === 'absentees' ? 'absentees' : 'attendees'}</span><small></small></div><div class="report-card"><strong>${uniqueMales}</strong><span>Male ${filters.mode === 'absentees' ? 'absentees' : 'attendees'}</span><small></small></div></section><section class="panel report-filters"><div class="panel-heading"><div><p class="eyebrow">Attendance report</p><h2>Choose filters</h2></div></div><form class="report-filter-grid" data-action="report-filter"><label>Report type<select name="mode"><option value="attendance" ${filters.mode !== 'absentees' ? 'selected' : ''}>Attendance</option><option value="absentees" ${filters.mode === 'absentees' ? 'selected' : ''}>Absentees on a Sabbath</option></select></label><label>Sabbath date<input type="date" name="sabbathDate" value="${esc(filters.sabbathDate)}" /></label><label>From date<input type="date" name="from" value="${esc(filters.from)}" /></label><label>To date<input type="date" name="to" value="${esc(filters.to)}" /></label><label>Person name<input name="name" value="${esc(filters.name)}" placeholder="Search by name or ID" /></label><label>Gender<select name="gender"><option value="">All genders</option><option ${filters.gender === 'Male' ? 'selected' : ''}>Male</option><option ${filters.gender === 'Female' ? 'selected' : ''}>Female</option></select></label><label>Family<select name="family"><option value="">All families</option>${familyOptions}</select></label><label>Life stage / detail<select name="detail"><option value="">All details</option>${details.map((detail) => `<option ${filters.detail === detail ? 'selected' : ''}>${detail}</option>`).join('')}</select></label>
 <div class="report-filter-actions">
  <button class="primary-button" type="submit">Run report</button>
  <button class="secondary-button" type="button" data-action="report-reset">
    Reset filters
  </button>
  <button class="secondary-button" type="button" data-action="report-export">
    Download results
  </button>
</div>
  </form></section><section class="panel"><div class="panel-heading"><div><p class="eyebrow">${filters.mode === 'absentees' ? 'Absent on selected Sabbath' : 'Matching check-ins'}</p><h2>${rows.length} results</h2></div></div>
  <div class="table-wrap"><table><thead><tr><th>${filters.mode === 'absentees' ? 'Status / date' : 'Date & time'}</th><th>Person</th><th>Gender</th><th>Family</th><th>Detail</th><th>Class</th></tr></thead><tbody>${rows.map(({ entry, member }) => `<tr>
  <td>${filters.mode === 'absentees' ? `Absent · ${esc(entry.date)}` : esc(entry.checkedInAt ? formatArrival(entry.checkedInAt) : entry.date)}</td><td><strong>${esc(member.name)}</strong><small>${esc(member.id)}</small></td><td>${esc(member.gender)}</td><td>${esc(member.family || '—')}</td><td>${esc(member.maritalStatus || '—')}</td>
  <td>${esc(member.className || '—')}</td></tr>`).join('') || `<tr>
  <td colspan="6">${emptyState('No check-ins match these filters.')}</td></tr>`}</tbody></table></div></section><section class="panel"><div class="panel-heading"><div><p class="eyebrow">Directory breakdown</p><h2>People by life stage</h2></div></div>
  <div class="breakdown"><div><span>Adults</span><strong>${Math.max(0, s.total - s.youth - s.children)}</strong>
  <div class="bar"><i style="width:${s.total ? ((s.total - s.youth - s.children) / s.total) * 100 : 0}%"></i></div></div>
  <div><span>Youth</span><strong>${s.youth}</strong><div class="bar"><i style="width:${s.total ? (s.youth / s.total) * 100 : 0}%"></i></div></div><div><span>Children</span><strong>${s.children}</strong>
  <div class="bar"><i style="width:${s.total ? (s.children / s.total) * 100 : 0}%"></i></div></div></div></section>`);
}

function recordRows() {
  const filters = state.recordFilters;
  const normalize = (value) => String(value ?? '').trim();

  return state.members
    .map((member) => ({
      ...member,
      id: normalize(member.id),
      name: normalize(member.name),
      category: normalize(member.category),
      gender: normalize(member.gender),
      family: normalize(member.family),
      phone: normalize(member.phone),
      maritalStatus: normalize(member.maritalStatus ?? member.marital_status),
      marriedGroup: normalize(member.marriedGroup ?? member.married_group),
      className: normalize(member.className ?? member.class_name),
      createdAt: normalize(member.createdAt ?? member.created_at)
    }))
    .filter((member) => {
      const query = filters.name.trim().toLowerCase();

      // Search across the member's available details.
      const searchable = [
        member.id,
        member.name,
        member.category,
        member.gender,
        member.family,
        member.phone,
        member.maritalStatus,
        member.marriedGroup,
        member.className,
        member.createdAt
      ].join(' ').toLowerCase();

      if (query && !searchable.includes(query)) return false;
      if (filters.gender && member.gender.toLowerCase() !== filters.gender.toLowerCase()) return false;
      if (filters.family && member.family.toLowerCase() !== filters.family.toLowerCase()) return false;
      if (filters.detail && member.maritalStatus.toLowerCase() !== filters.detail.toLowerCase()) return false;
      if (filters.category && member.category.toLowerCase() !== filters.category.toLowerCase()) return false;
      if (filters.marriedGroup && member.marriedGroup.toLowerCase() !== filters.marriedGroup.toLowerCase()) return false;
      if (filters.className && member.className.toLowerCase() !== filters.className.toLowerCase()) return false;

      return true;
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

function records() {
  const rows = recordRows();
  const filters = state.recordFilters;

  const optionList = (values, selected) =>
    values.map((value) =>
      `<option value="${esc(value)}" ${selected === value ? 'selected' : ''}>${esc(value)}</option>`
    ).join('');

  const uniqueOptions = (field) => [
    ...new Set(state.members.map((member) =>
      String(member[field] ?? member[
        field === 'maritalStatus' ? 'marital_status' :
        field === 'marriedGroup' ? 'married_group' :
        field === 'className' ? 'class_name' : field
      ] ?? '').trim()
    ))
  ].filter(Boolean).sort((a, b) => a.localeCompare(b));

  const families = [...new Set([
    ...state.families,
    ...uniqueOptions('family')
  ])].sort((a, b) => a.localeCompare(b));

  const genders = uniqueOptions('gender');
  const categories = uniqueOptions('category');
  const details = uniqueOptions('maritalStatus');
  const groups = uniqueOptions('marriedGroup');
  const classes = uniqueOptions('className');

  const checkedInCount = rows.filter((member) =>
    state.attendance.some((entry) =>
      String(entry.memberId ?? entry.member_id ?? '') === member.id
    )
  ).length;

  return shell(`
    <section class="page-heading compact">
      <div>
        <p class="eyebrow"></p>
        <h1>Church Records</h1>
        <p class="subheading"></p>
      </div>
      <button class="secondary-button" data-action="records-reset">Reset filters</button>
    </section>

    <section class="report-grid">
      <div class="report-feature">
        <p class="eyebrow">Matching records</p>
        <strong>${rows.length}</strong>
        <small></small>
      </div>
      <div class="report-card">
        <strong>${state.members.length}</strong>
        <span>Total registered</span>
        <small></small>
      </div>
      <div class="report-card">
        <strong>${Math.max(0, rows.length - checkedInCount)}</strong>
        <span>Never checked in</span>
        <small></small>
      </div>
      <div class="report-card">
        <strong>${new Set(rows.map((member) => member.family).filter(Boolean)).size}</strong>
        <span>Families represented</span>
        <small></small>
      </div>
    </section>

    <section class="panel report-filters">
      <div class="panel-heading">
        <div>
          <p class="eyebrow"></p>
          <h2>Find church records</h2>
        </div>
      </div>

      <form class="report-filter-grid" data-action="records-filter">
        <label>Search all details
          <input name="name" value="${esc(filters.name)}"
            placeholder="Name, ID, phone, group, class..." />
        </label>

        <label>Gender
          <select name="gender">
            <option value="">All genders</option>
            ${optionList(genders, filters.gender)}
          </select>
        </label>

        <label>Family
          <select name="family">
            <option value="">All families</option>
            ${optionList(families, filters.family)}
          </select>
        </label>

        <label>Category
          <select name="category">
            <option value="">All categories</option>
            ${optionList(categories, filters.category)}
          </select>
        </label>

        <label>Life stage / detail
          <select name="detail">
            <option value="">All details</option>
            ${optionList(details, filters.detail)}
          </select>
        </label>

        <label>Married group
          <select name="marriedGroup">
            <option value="">All groups</option>
            ${optionList(groups, filters.marriedGroup)}
          </select>
        </label>

        <label>Class
          <select name="className">
            <option value="">All classes</option>
            ${optionList(classes, filters.className)}
          </select>
        </label>

        <div class="report-filter-actions">
          <button class="primary-button" type="submit">Apply filters</button>
          <button class="secondary-button" type="button" data-action="records-reset">Reset</button>
          <button class="secondary-button" type="button" data-action="records-export">Download CSV</button>
        </div>
      </form>
    </section>

    <section class="panel">
      <div class="panel-heading">
        <div>
          <p class="eyebrow">Complete directory</p>
          <h2>${rows.length} records</h2>
        </div>
      </div>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Member ID</th>
              <th>Full name</th>
              <th>Category</th>
              <th>Gender</th>
              <th>Family</th>
              <th>Phone</th>
              <th>Life stage / detail</th>
              <th>Married group</th>
              <th>Class</th>
              <th>Registered</th>
              <th>Attendance</th>
            </tr>
          </thead>
          <tbody>
            ${rows.map((member) => {
              const hasAttendance = state.attendance.some((entry) =>
                String(entry.memberId ?? entry.member_id ?? '') === member.id
              );

              return `
                <tr>
                  <td>${esc(member.id || '—')}</td>
                  <td><strong>${esc(member.name || '—')}</strong></td>
                  <td>${esc(member.category || '—')}</td>
                  <td>${esc(member.gender || '—')}</td>
                  <td>${esc(member.family || '—')}</td>
                  <td>${esc(member.phone || '—')}</td>
                  <td>${esc(member.maritalStatus || '—')}</td>
                  <td>${esc(member.marriedGroup || '—')}</td>
                  <td>${esc(member.className || '—')}</td>
                  <td>${esc(member.createdAt ? member.createdAt.slice(0, 10) : '—')}</td>
                  <td>${hasAttendance ? 'Has check-ins' : 'No check-ins'}</td>
                </tr>
              `;
            }).join('') || `
              <tr><td colspan="11">${emptyState('No records match these filters.')}</td></tr>
            `}
          </tbody>
        </table>
      </div>
    </section>
  `);
}

function settings() {
  const query = state.query.trim().toLowerCase();
  const members = state.members.filter((member) =>
    !query || [
      member.name,
      member.id,
      member.phone,
      member.family,
      member.gender,
      member.maritalStatus
    ].some((value) => String(value ?? '').toLowerCase().includes(query))
  );

  return shell(`
    <section class="page-heading compact">
      <div>
        <p class="eyebrow">Administrator tools</p>
        <h1>Settings</h1>
        <p class="subheading">Manage people and church families.</p>
      </div>
    </section>
    <section class="panel">
      <div class="panel-heading">
        <div><p class="eyebrow">Church families</p><h2>Add a family</h2></div>
      </div>
      <form class="family-form" data-action="family-create">
        <label>Family name<input name="name" maxlength="50" required placeholder="Enter a family name" /></label>
        <button class="primary-button" type="submit">Add family</button>
      </form>
      <div class="family-list">${state.families.map((family) => `<div class="family-row"><span class="family-name">${esc(family)}</span><strong>${state.members.filter((member) => member.family === family).length}</strong><small>people</small></div>`).join('')}</div>
    </section>
    <section class="panel">
      <div class="panel-heading">
        <div><p class="eyebrow">Member directory</p><h2>Search and manage people</h2></div>
        <button class="primary-button" data-action="show-form"><span>+</span> Add person</button>
      </div>
      <div class="table-toolbar">
        <label class="search-box"><span>⌕</span><input data-search placeholder="Search name, ID, family, or phone" value="${esc(state.query)}" /></label>
        <span class="results-count">${members.length} people</span>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Person</th><th>Family</th><th>Marital status</th><th>Phone</th><th>Actions</th></tr></thead>
          <tbody>${members.map((member) => `<tr>
            <td><strong>${esc(member.name)}</strong><small>${esc(member.id)}</small></td>
            <td>${esc(member.family || '—')}</td><td>${esc(member.maritalStatus || '—')}</td><td>${esc(member.phone || '—')}</td>
            <td><button class="secondary-button" data-edit-member="${esc(member.id)}">Edit</button> <button class="secondary-button delete-button" data-delete-member="${esc(member.id)}">Delete</button></td>
          </tr>`).join('') || `<tr><td colspan="5">${emptyState('No people match your search.')}</td></tr>`}</tbody>
        </table>
      </div>
    </section>
  `);
}

function render() {
  const pages = {
    overview,
    'check-in': checkIn,
    members,
    attendance,
    reports,
    records,
    settings
  };

  document.querySelector('#app').innerHTML =
    (pages[state.view] || overview)();

  bindEvents();
}
function showToast(message, error = false) { const toast = document.createElement('div'); toast.className = `toast ${error ? 'error' : ''}`; toast.textContent = message; document.body.append(toast); setTimeout(() => toast.remove(), 3200); }

function bindEvents() {
  document.querySelectorAll('[data-view]').forEach((element) => element.addEventListener('click', () => { state.view = element.dataset.view; state.query = ''; render(); }));
  document.querySelectorAll('[data-search]').forEach((input) => input.addEventListener('input', (event) => { state.query = event.target.value; render(); document.querySelector('[data-search]')?.focus(); document.querySelector('[data-search]')?.setSelectionRange(state.query.length, state.query.length); }));
  document.querySelectorAll('[data-checkin]').forEach((button) => button.addEventListener('click', () => {
    if (isCheckedIn(button.dataset.checkin)) removeAttendance(button.dataset.checkin);
    else markPresent(button.dataset.checkin);
  }));
  document.querySelectorAll('[data-date]').forEach((input) => input.addEventListener('change', (event) => { state.today = event.target.value; render(); }));
  document.querySelectorAll('[data-date-chip]').forEach((button) => button.addEventListener('click', () => { state.today = button.dataset.dateChip; render(); }));
  document.querySelector('[data-action="show-form"]')?.addEventListener('click', showMemberForm);
  document.querySelector('[data-action="export"]')?.addEventListener('click', exportCsv);
  document.querySelector('[data-action="report-filter"]')
  ?.addEventListener('submit', (event) => {
    event.preventDefault();

    const form = event.currentTarget;
    const data = new FormData(form);

    const from = String(data.get('from') || '');
    const to = String(data.get('to') || '');
    const mode = String(data.get('mode') || 'attendance');
    const sabbathDate = String(data.get('sabbathDate') || '');

    if (from && to && from > to) {
      showToast('The start date cannot be after the end date.', true);
      return;
    }
    if (mode === 'absentees' && !sabbathDate) {
      showToast('Choose a Sabbath date to report absentees.', true);
      return;
    }

    state.reportFilters = {
      from,
      to,
      sabbathDate,
      mode,
      gender: String(data.get('gender') || ''),
      family: String(data.get('family') || ''),
      detail: String(data.get('detail') || ''),
      name: String(data.get('name') || '')
    };

    // Refresh the report using the selected filters.
    render();
  });  
  document.querySelector('[data-action="report-reset"]')
  ?.addEventListener('click', () => {
    state.reportFilters = {
      from: '',
      to: '',
      gender: '',
      family: '',
      detail: '',
      name: '',
      sabbathDate: state.today,
      mode: 'attendance'
    };

    render();
  });
  document.querySelector('[data-action="report-export"]')?.addEventListener('click', () => exportReportCsv(reportRows()));
  document.querySelector('[data-action="family-create"]')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    const name = String(formData.get('name') || '').trim();
    try {
      const family = await apiRequest('/families', {
        method: 'POST',
        body: JSON.stringify({ name })
      });
      state.families = [...state.families, family.name].sort((a, b) => a.localeCompare(b));
      render();
      showToast(`${family.name} family added`);
    } catch (error) {
      showToast(error.message, true);
    }
  });
  document.querySelectorAll('[data-edit-member]').forEach((button) => {
    button.addEventListener('click', () => {
      const member = state.members.find((person) => person.id === button.dataset.editMember);
      if (member) showMemberForm(member);
    });
  });
  document.querySelectorAll('[data-delete-member]').forEach((button) => {
    button.addEventListener('click', () => deleteMember(button.dataset.deleteMember));
  });
  
  document.querySelector('[data-action="records-filter"]')
    ?.addEventListener('submit', (event) => {
      event.preventDefault();

      const data = new FormData(event.currentTarget);

      state.recordFilters = {
        name: String(data.get('name') || ''),
        gender: String(data.get('gender') || ''),
        family: String(data.get('family') || ''),
        detail: String(data.get('detail') || ''),
        category: String(data.get('category') || ''),
        marriedGroup: String(data.get('marriedGroup') || ''),
        className: String(data.get('className') || '')
      };

      render();
    });

  document.querySelectorAll('[data-action="records-reset"]')
    .forEach((button) => {
      button.addEventListener('click', () => {
        state.recordFilters = {
          name: '',
          gender: '',
          family: '',
          detail: '',
          category: '',
          marriedGroup: '',
          className: ''
        };

        render();
      });
    });

  document.querySelector('[data-action="records-export"]')
    ?.addEventListener('click', () => {
      exportRecordsCsv(recordRows());
    });
  document.querySelector('[data-action="logout"]')?.addEventListener('click', async () => { try { await apiRequest('/auth/logout', { method: 'POST' }); } finally { endSession(); } });
}

async function markPresent(memberId) {
  if (isCheckedIn(memberId)) return;
  const entry = { memberId, date: state.today, status: 'Present', checkedInAt: new Date().toISOString() };
  try {
    await createAttendance(entry);
    state.attendance.push(entry);
    saveLocal();
    showToast('Attendance recorded');
  } catch (error) {
    showToast(`Attendance could not be saved: ${error.message}`, true);
  }
  render();
}

async function removeAttendance(memberId) {
  try {
    await apiRequest(`/attendance?memberId=${encodeURIComponent(memberId)}&date=${encodeURIComponent(state.today)}`, {
      method: 'DELETE'
    });
    state.attendance = state.attendance.filter((entry) =>
      entry.memberId !== memberId || entry.date !== state.today
    );
    saveLocal();
    showToast('Check-in removed');
  } catch (error) {
    showToast(`Check-in could not be removed: ${error.message}`, true);
  }
  render();
}

async function deleteMember(memberId) {
  const member = state.members.find((person) => person.id === memberId);
  if (!member || !window.confirm(`Delete ${member.name}? This will also remove their attendance records.`)) return;

  try {
    await apiRequest(`/members?id=${encodeURIComponent(memberId)}`, { method: 'DELETE' });
    state.members = state.members.filter((person) => person.id !== memberId);
    state.attendance = state.attendance.filter((entry) => entry.memberId !== memberId);
    saveLocal();
    render();
    showToast(`${member.name} deleted`);
  } catch (error) {
    showToast(`Person could not be deleted: ${error.message}`, true);
  }
}

function showMemberForm(member = null) {
  const editing = Boolean(member);
  const selectedFamily = member?.family || '';
  const familyOptions = state.families.map((family) =>
    `<option value="${esc(family)}" ${family === selectedFamily ? 'selected' : ''}>${esc(family)}</option>`
  ).join('');
  const statuses = ['Children', 'Ambassadors', 'Young adults', 'Married', 'Not Married'];
  if (member?.maritalStatus && !statuses.includes(member.maritalStatus)) statuses.unshift(member.maritalStatus);
  const statusOptions = statuses.map((status) =>
    `<option value="${esc(status)}" ${status === member?.maritalStatus ? 'selected' : ''}>${esc(status)}</option>`
  ).join('');
  const modal = document.createElement('div');
  modal.className = 'modal-backdrop';
  modal.innerHTML = `<form class="modal" id="member-form"><button type="button" class="modal-close" data-close>×</button><p class="eyebrow">${editing ? 'Edit record' : 'New record'}</p><h2>${editing ? 'Edit person details' : 'Add a person'}</h2>
    <div class="form-grid">
      <label>Full name<input name="name" required maxlength="150" value="${esc(member?.name || '')}" placeholder="e.g. Ruth Nankunda" /></label>
      <label>Family <span class="required-field">(required)</span><select name="family" required><option value="">Choose a family</option>${familyOptions}</select></label>
      <label>Gender<select name="gender" required><option value="">Choose gender</option><option ${member?.gender === 'Male' ? 'selected' : ''}>Male</option><option ${member?.gender === 'Female' ? 'selected' : ''}>Female</option></select></label>
      <label>Marital status / life stage<select name="maritalStatus" required><option value="">Choose a status</option>${statusOptions}</select></label>
      <label>Married group<select name="marriedGroup"><option value="">Choose a group</option><option ${member?.marriedGroup === 'Adventist Women' ? 'selected' : ''}>Adventist Women</option><option ${member?.marriedGroup === 'Adventist Men' ? 'selected' : ''}>Adventist Men</option></select></label>
      <label>Class<select name="className"><option value="">Choose a class</option><option ${member?.className === 'Bible class' ? 'selected' : ''}>Bible class</option><option ${member?.className === 'Lesson class' ? 'selected' : ''}>Lesson class</option><option ${member?.className === "Children's class" ? 'selected' : ''}>Children's class</option></select></label>
      <label>Phone number<input name="phone" type="tel" value="${esc(member?.phone || '')}" placeholder="07xx xxx xxx" /></label>
    </div>
    <div class="modal-actions"><button type="button" class="secondary-button" data-close>Cancel</button><button class="primary-button" type="submit">${editing ? 'Save changes' : 'Save person'}</button></div>
  </form>`;
  document.body.append(modal);
  modal.querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', () => modal.remove()));
  modal.querySelector('input[name="name"]').focus();
  modal.querySelector('form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    const record = {
      ...(editing ? { id: member.id } : {}),
      name: String(formData.get('name') || '').trim(),
      gender: String(formData.get('gender') || ''),
      maritalStatus: String(formData.get('maritalStatus') || ''),
      family: String(formData.get('family') || ''),
      marriedGroup: String(formData.get('marriedGroup') || ''),
      className: String(formData.get('className') || ''),
      phone: String(formData.get('phone') || '').trim(),
      createdAt: member?.createdAt || state.today
    };

    try {
      const savedMember = await apiRequest('/members', {
        method: editing ? 'PUT' : 'POST',
        body: JSON.stringify(editing ? record : { ...record, id: nextMemberId() })
      });
      if (editing) {
        state.members = state.members.map((person) => person.id === member.id ? savedMember : person);
      } else {
        state.members.push(savedMember);
      }
      saveLocal();
      modal.remove();
      state.view = editing ? 'settings' : 'members';
      render();
      showToast(editing ? `${record.name} updated` : `${record.name} added to the directory`);
    } catch (error) {
      showToast(error.message, true);
    }
  });
}

function nextMemberId() {
  let nextId = 1;
  while (state.members.some((person) => person.id === `M-${String(nextId).padStart(3, '0')}`)) nextId += 1;
  return `M-${String(nextId).padStart(3, '0')}`;
}

function exportCsv() { const rows = [['Member ID', 'Name', 'Category', 'Gender', 'Family', 'Marital status', 'Phone'], ...state.members.map((member) => [member.id, member.name, member.category, member.gender, member.family, member.maritalStatus, member.phone])]; const csv = rows.map((row) => row.map((cell) => `"${String(cell || '').replaceAll('"', '""')}"`).join(',')).join('\n'); const link = document.createElement('a'); link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); link.download = `bethel-directory-${state.today}.csv`; link.click(); URL.revokeObjectURL(link.href); showToast('CSV report downloaded'); }

function exportReportCsv(rows) { const data = [['Date', 'Status', 'Arrival time', 'Member ID', 'Name', 'Gender', 'Family', 'Detail', 'Class'], ...rows.map(({ entry, member }) => [entry.date, entry.status || 'Present', entry.checkedInAt || '', member.id, member.name, member.gender, member.family, member.maritalStatus, member.className])]; const csv = data.map((row) => row.map((cell) => `"${String(cell || '').replaceAll('"', '""')}"`).join(',')).join('\n'); const link = document.createElement('a'); link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); link.download = `bethel-${state.reportFilters.mode === 'absentees' ? 'absentees' : 'attendance'}-report-${state.reportFilters.sabbathDate || 'all-dates'}.csv`; link.click(); URL.revokeObjectURL(link.href); showToast('Report downloaded'); }


function exportRecordsCsv(rows) {
  const data = [
    [
      'Member ID',
      'Name',
      'Category',
      'Gender',
      'Family',
      'Phone',
      'Life stage / detail',
      'Married group',
      'Class',
      'Registration date',
      'Attendance status'
    ],
    ...rows.map((member) => {
      const hasAttendance = state.attendance.some((entry) =>
        String(entry.memberId ?? entry.member_id ?? '') === member.id
      );

      return [
        member.id,
        member.name,
        member.category,
        member.gender,
        member.family,
        member.phone,
        member.maritalStatus,
        member.marriedGroup,
        member.className,
        member.createdAt,
        hasAttendance ? 'Has check-ins' : 'No check-ins'
      ];
    })
  ];

  const csv = data
    .map((row) =>
      row.map((cell) =>
        `"${String(cell ?? '').replaceAll('"', '""')}"`
      ).join(',')
    )
    .join('\r\n');

  const link = document.createElement('a');
  const url = URL.createObjectURL(
    new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8;' })
  );

  link.href = url;
  link.download = `bethel-church-records-${state.today}.csv`;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);

  showToast('Church records downloaded');
}

function renderLogin(message = '') { document.querySelector('#app').innerHTML = `<main class="login-page"><div class="login-art"><div class="login-brand"><span class="brand-mark">B</span> BETHEL SDA CHURCH</div><div class="login-message">
  
  <h1>Welcome to<br /><em>Bethel SDA</em><br />Church Database</h1>

  </div><div class="login-footer">Kampala · Uganda <span>•</span> Est. 2026</div></div><section class="login-panel"><div class="login-panel-inner"><div class="mobile-login-mark">B</div><p class="eyebrow">Church Records</p>
  <h2>Sign in Here</h2>
  
  <form id="login-form">${message ? `<p class="login-timeout-message">${esc(message)}</p>` : ''}<label>Username<input name="username" autocomplete="username" placeholder="Enter username" required /></label><label>Password<div class="password-field"><input name="password" type="password" autocomplete="current-password" placeholder="Enter password" required /><button class="password-toggle" type="button" aria-label="Show password" title="Show password" data-password-toggle><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 12s3.5-5 9.5-5 9.5 5 9.5 5-9.5 5-9.5 5Z" /><circle cx="12" cy="12" r="2.5" /><path class="eye-slash" d="m4 4 16 16" /></svg></button></div></label><button class="primary-button full-width" type="submit">Enter dashboard <span>→</span></button><p class="login-note">Bethel SDA Church · Members & Sabbath Attendance</p></form></div></section></main>`; const loginForm = document.querySelector('#login-form'); const passwordInput = loginForm.querySelector('input[name="password"]'); const passwordToggle = loginForm.querySelector('[data-password-toggle]'); passwordToggle.addEventListener('click', () => { const isVisible = passwordInput.type === 'text'; passwordInput.type = isVisible ? 'password' : 'text'; passwordToggle.classList.toggle('is-visible', !isVisible); passwordToggle.setAttribute('aria-label', isVisible ? 'Show password' : 'Hide password'); passwordToggle.setAttribute('title', isVisible ? 'Show password' : 'Hide password'); }); loginForm.addEventListener('submit', async (event) => { event.preventDefault(); const data = new FormData(event.target); try { await apiRequest('/auth/login', { method: 'POST', body: JSON.stringify({ username: data.get('username'), password: data.get('password') }) }); localStorage.setItem(SESSION_KEY, 'authenticated'); startInactivityMonitor(); render(); } catch (error) { showToast(error.message, true); } }); }

async function bootstrap() {
  if (localStorage.getItem(SESSION_KEY) !== 'authenticated') return renderLogin();
  const lastActivity = Number(localStorage.getItem(SESSION_ACTIVITY_KEY)) || Date.now();
  if (Date.now() - lastActivity >= INACTIVITY_TIMEOUT) return endSession('Your session expired after one hour of inactivity. Please log in again.');
  try {
    await apiRequest('/auth/session');
    startInactivityMonitor();
  } catch (error) {
    return endSession(error.message);
  }
  try {
    await hydrateFromDatabase();
  } catch (error) {
    return endSession(error.message);
  }
  render();
}

bootstrap();

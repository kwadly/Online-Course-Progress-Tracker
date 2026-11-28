// Study Tracking pages (Mohammed's service). It has its own API address.
async function studyApi(method, path, body) {
  if (!window.STUDY_API_URL || window.STUDY_API_URL.indexOf('PASTE') === 0) {
    throw new Error('The Study Tracking address is not set in config.js yet');
  }
  const headers = {};
  if (token) headers.Authorization = 'Bearer ' + token;
  if (body) headers['Content-Type'] = 'application/json';
  const res = await fetch(window.STUDY_API_URL + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  let data = null;
  try { data = await res.json(); } catch (e) { /* no body */ }
  if (res.status === 401 && token) { logout(); throw new Error('Session expired, please log in again'); }
  if (!res.ok) throw new Error((data && data.error) || 'Request failed (' + res.status + ')');
  return data;
}

function hm(min) { return Math.floor(min / 60) + 'h ' + (min % 60) + 'm'; }
function labelOf(r) { return r.title || r.course_title || r.module_title || ''; }
function listOf(r, key) { return Array.isArray(r) ? r : (r[key] || []); }

async function enrolledCourses() {
  const list = await api('GET', '/api/enrollments/me');
  return list.filter((e) => e.status === 'active');
}

// ---------- dashboard ----------
async function dashboardView(days = 14) {
  setTitle('Dashboard');
  const sel = el('select', {}, ...[7, 14, 30, 90].map((n) =>
    el('option', { value: n, textContent: 'Deadlines: next ' + n + ' days', selected: n === days })));
  sel.onchange = () => replace(dashboardView, Number(sel.value));
  app_append(sel);
  try {
    const d = await studyApi('GET', '/api/dashboard?days=' + days);
    const w = d.weekly;
    app_append(el('div', { className: 'card' }, el('h3', { textContent: 'This week' }),
      el('div', { textContent: w.hours_studied + ' hours studied' + (w.goal_hours ? ' of a ' + w.goal_hours + ' hour goal (' + w.percent_of_goal + '%)' : ' (no weekly goal set)') }),
      el('div', { className: 'bar' }, el('div', { style: 'width:' + Math.min(100, w.percent_of_goal || 0) + '%' }))));

    const prog = el('div', { className: 'card' }, el('h3', { textContent: 'Course progress' }));
    if (d.progress.length === 0) prog.append(el('small', { textContent: 'No active courses.' }));
    d.progress.forEach((c) => prog.append(el('div', {},
      el('b', { textContent: labelOf(c) || ('Course ' + c.course_id) }), '  ',
      el('small', { textContent: c.completed_modules + ' of ' + c.total_modules + ' modules (' + c.percent + '%)' }),
      el('div', { className: 'bar' }, el('div', { style: 'width:' + c.percent + '%' })))));
    app_append(prog);

    const dl = el('div', { className: 'card' }, el('h3', { textContent: 'Upcoming deadlines' }));
    if (d.upcoming_deadlines.length === 0) dl.append(el('small', { textContent: 'Nothing due in this window.' }));
    d.upcoming_deadlines.forEach((m) => dl.append(el('div', { className: 'row' },
      el('span', { textContent: (m.module_title || m.title || ('Module ' + m.module_id)) + (m.course_title ? ' (' + m.course_title + ')' : '') }),
      el('span', { className: 'tag', textContent: 'due ' + String(m.due_date).slice(0, 10) }))));
    app_append(dl);
  } catch (e) { fail(e); }
}

// ---------- study log ----------
async function studyLogView() {
  setTitle('Study log');
  try {
    const courses = await enrolledCourses();
    const sel = el('select', {}, ...courses.map((e) =>
      el('option', { value: e.course_id, textContent: e.title || e.course_title || ('Course ' + e.course_id) })));
    const mins = el('input', { type: 'number', min: 1, placeholder: 'Minutes', style: 'width:110px' });
    app_append(el('div', { className: 'card' }, el('h3', { textContent: 'Log a study session' }),
      courses.length
        ? el('div', {}, sel, ' ', mins, ' ', el('button', { textContent: 'Log', onclick: async () => {
            try {
              await studyApi('POST', '/api/study-sessions', { course_id: Number(sel.value), minutes: Number(mins.value) });
              refresh(); show('Session logged');
            } catch (e) { fail(e); }
          } }))
        : el('small', { textContent: 'Enroll in a course first.' })));

    const rows = listOf(await studyApi('GET', '/api/study-sessions'), 'sessions');
    const card = el('div', { className: 'card' }, el('h3', { textContent: 'Your sessions' }));
    if (rows.length === 0) card.append(el('small', { textContent: 'No sessions yet.' }));
    rows.forEach((s) => card.append(el('div', { className: 'row' },
      el('span', { textContent: labelOf(s) || ('Course ' + s.course_id) }),
      el('span', {}, hm(s.minutes) + '  ', el('small', { textContent: new Date(s.studied_at).toLocaleString() })))));
    app_append(card);
  } catch (e) { fail(e); }
}

// ---------- weekly goal and summary ----------
async function goalView() {
  setTitle('Weekly goal');
  try {
    let g = null;
    try { g = await studyApi('GET', '/api/weekly-goal'); } catch (e) { if (!/No weekly goal/.test(e.message)) throw e; }
    const hours = el('input', { type: 'number', min: 0.1, step: 0.1, placeholder: 'Hours per week', value: g ? g.hours_per_week : '', style: 'width:150px' });
    app_append(el('div', { className: 'card' }, el('h3', { textContent: 'Weekly goal' }), hours, ' ',
      el('button', { textContent: 'Save', onclick: async () => {
        try { await studyApi('PUT', '/api/weekly-goal', { hours_per_week: Number(hours.value) }); refresh(); show('Goal saved'); } catch (e) { fail(e); }
      } })));

    const s = await studyApi('GET', '/api/study/weekly-summary');
    const card = el('div', { className: 'card' }, el('h3', { textContent: 'This week' }),
      el('div', { textContent: 'Studied: ' + hm(s.total_minutes) + (s.goal_minutes ? ' of ' + hm(s.goal_minutes) + ' (' + s.percent_of_goal + '%), ' + hm(s.remaining_minutes) + ' left' : ' (set a goal to see progress)') }));
    if (s.goal_minutes) card.append(el('div', { className: 'bar' }, el('div', { style: 'width:' + Math.min(100, s.percent_of_goal) + '%' })));
    (s.by_course || []).forEach((c) => card.append(el('div', { className: 'row' },
      el('span', { textContent: labelOf(c) || ('Course ' + c.course_id) }), el('span', { textContent: hm(c.minutes) }))));
    app_append(card);
  } catch (e) { fail(e); }
}

// ---------- weekly study plan ----------
async function planView() {
  setTitle('Study plan');
  app_append(el('div', { className: 'card row' },
    el('span', { textContent: 'Splits your weekly goal across your courses by deadlines and remaining modules.' }),
    el('button', { textContent: 'Generate plan', onclick: async () => {
      try { await studyApi('POST', '/api/study-plans/generate'); refresh(); show('Plan generated'); } catch (e) { fail(e); }
    } })));
  try {
    const p = await studyApi('GET', '/api/study-plans/current');
    const card = el('div', { className: 'card' },
      el('h3', { textContent: 'Week of ' + String(p.week_start).slice(0, 10) + ' (' + hm(p.total_minutes) + ' planned)' }));
    p.plan.forEach((r) => card.append(el('div', { className: 'row' },
      el('span', { textContent: labelOf(r) || ('Course ' + r.course_id) }), el('span', { textContent: hm(r.planned_minutes) }))));
    app_append(card);
  } catch (e) {
    if (/No plan/.test(e.message)) app_append(el('p', { className: 'muted', textContent: 'No plan for this week yet.' }));
    else fail(e);
  }
}

// ---------- reminders and at-risk alerts ----------
async function remindersView(type = '') {
  setTitle('Reminders');
  const sel = el('select', {},
    el('option', { value: '', textContent: 'All', selected: type === '' }),
    el('option', { value: 'deadline_reminder', textContent: 'Deadline reminders', selected: type === 'deadline_reminder' }),
    el('option', { value: 'at_risk_alert', textContent: 'At-risk alerts', selected: type === 'at_risk_alert' }));
  sel.onchange = () => replace(remindersView, sel.value);
  app_append(sel);
  try {
    const rows = listOf(await studyApi('GET', '/api/reminders' + (type ? '?type=' + type : '')), 'reminders');
    if (rows.length === 0) app_append(el('p', { className: 'muted', textContent: 'No reminders yet.' }));
    rows.forEach((r) => app_append(el('div', { className: 'card row' },
      el('div', {}, el('b', { textContent: r.type === 'at_risk_alert' ? 'At-risk alert' : 'Deadline reminder' }), el('br'),
        el('small', { textContent: (labelOf(r) || ('Module ' + r.module_id)) + ' - ' + new Date(r.remind_at).toLocaleString() })),
      el('div', {}, r.risk_level ? el('span', { className: 'tag', textContent: r.risk_level + ' risk' }) : '', ' ',
        el('span', { className: 'tag', textContent: r.status })))));
  } catch (e) { fail(e); }
}
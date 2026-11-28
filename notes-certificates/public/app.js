// Front end for the Notes & Certificates service.
// - Login and the list of my courses come from the Course & Enrollment service (port 3000).
// - Notes and certificates come from this service (same address as this page).
// All data on screen is loaded from the APIs; nothing is hard-coded.

const NOTES_API = ''; // same origin as this page
let authApi = localStorage.getItem('authApi') || 'http://localhost:3000';
let token = sessionStorage.getItem('token');
let me = JSON.parse(sessionStorage.getItem('me') || 'null');
let myCourses = []; // [{ course_id, title, status }]

const $ = (id) => document.getElementById(id);

// ---------- small helpers ----------

// Builds an element safely: text is always set with textContent, never innerHTML
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (key === 'class') node.className = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value);
  }
  for (const child of children) {
    if (child === null || child === undefined) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

let toastTimer;
function toast(message, isError = false) {
  const box = $('toast');
  box.textContent = message;
  box.className = 'toast' + (isError ? ' error' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => box.classList.add('hidden'), 4000);
}

function formatDate(value) {
  return new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

function formatSize(bytes) {
  if (bytes < 1024) return bytes + ' B';
  return bytes < 1024 * 1024 ? (bytes / 1024).toFixed(0) + ' KB' : (bytes / 1024 / 1024).toFixed(1) + ' MB';
}

// Calls an API and returns the JSON. Shows the server's {"error": "..."} message on failure.
async function api(base, path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (token) headers.Authorization = 'Bearer ' + token;
  if (options.json !== undefined) {
    headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(options.json);
  }
  let res;
  try {
    res = await fetch(base + path, { ...options, headers });
  } catch (err) {
    throw new Error('Cannot reach ' + (base || 'the server') + '. Is it running?');
  }
  if (res.status === 401 && token) {
    logout();
    throw new Error('Your session expired. Please log in again');
  }
  if (res.status === 204) return null;
  const isJson = (res.headers.get('content-type') || '').includes('application/json');
  const data = isJson ? await res.json() : null;
  if (!res.ok) throw new Error((data && data.error) || 'Request failed (' + res.status + ')');
  return data;
}

// ---------- login ----------

function showApp() {
  $('loginView').classList.add('hidden');
  $('appView').classList.remove('hidden');
  $('who').classList.remove('hidden');
  $('whoName').textContent = me.name + ' (' + me.role + ')';
}

function logout() {
  token = null;
  me = null;
  sessionStorage.clear();
  $('appView').classList.add('hidden');
  $('who').classList.add('hidden');
  $('loginView').classList.remove('hidden');
}

$('authApiInput').value = authApi;

$('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = new FormData(e.target);
  authApi = (form.get('authApi') || 'http://localhost:3000').replace(/\/$/, '');
  localStorage.setItem('authApi', authApi);
  try {
    const data = await api(authApi, '/api/auth/login', {
      method: 'POST',
      json: { email: form.get('email'), password: form.get('password') },
    });
    if (data.user.role !== 'student') {
      throw new Error('Notes and certificates are for student accounts');
    }
    token = data.token;
    me = data.user;
    sessionStorage.setItem('token', token);
    sessionStorage.setItem('me', JSON.stringify(me));
    e.target.reset();
    $('authApiInput').value = authApi;
    await start();
  } catch (err) {
    token = null;
    toast(err.message, true);
  }
});

$('logoutBtn').addEventListener('click', logout);

// ---------- tabs ----------

document.querySelectorAll('.tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t === tab));
    $('notesTab').classList.toggle('hidden', tab.dataset.tab !== 'notes');
    $('certsTab').classList.toggle('hidden', tab.dataset.tab !== 'certs');
  });
});

// ---------- courses (from Khaled's service) ----------

async function loadMyCourses() {
  try {
    myCourses = await api(authApi, '/api/enrollments/me');
  } catch (err) {
    myCourses = [];
    toast('Could not load your courses: ' + err.message, true);
  }
  // Notes can link only to active courses; certificates also to completed ones
  fillCourseSelect($('noteCourse'), myCourses.filter((c) => c.status === 'active'), 'Not linked');
  fillCourseSelect($('filterCourse'), myCourses, 'All courses');
  fillCourseSelect($('certCourse'), myCourses, 'Not linked');
}

function fillCourseSelect(select, courses, emptyLabel) {
  select.replaceChildren(el('option', { value: '' }, emptyLabel));
  for (const c of courses) {
    select.append(el('option', { value: c.course_id }, c.title + (c.status === 'completed' ? ' (completed)' : '')));
  }
}

async function loadModules(courseId, selectedModuleId) {
  const select = $('noteModule');
  select.replaceChildren(el('option', { value: '' }, 'Not linked'));
  select.disabled = !courseId;
  if (!courseId) return;
  try {
    const course = await api(authApi, '/api/courses/' + courseId);
    for (const m of course.modules) {
      select.append(el('option', { value: m.id }, m.position + '. ' + m.title));
    }
    if (selectedModuleId) select.value = String(selectedModuleId);
  } catch (err) {
    toast('Could not load modules: ' + err.message, true);
  }
}

$('noteCourse').addEventListener('change', (e) => loadModules(e.target.value));

// ---------- notes ----------

async function loadNotes() {
  const form = new FormData($('filterForm'));
  const params = new URLSearchParams();
  for (const key of ['search', 'course_id', 'tag']) {
    const value = (form.get(key) || '').trim();
    if (value) params.set(key, value);
  }
  params.set('limit', '50');
  try {
    const data = await api(NOTES_API, '/api/notes?' + params);
    renderNotes(data);
  } catch (err) {
    toast(err.message, true);
  }
}

function renderNotes({ notes, total }) {
  $('noteCount').textContent = total;
  const list = $('noteList');
  if (!notes.length) {
    list.replaceChildren(el('li', { class: 'empty' }, 'No notes found.'));
    return;
  }
  list.replaceChildren(...notes.map((n) => el('li', {},
    el('div', { class: 'head' },
      el('span', { class: 'title' }, n.title),
      el('span', { class: 'actions' },
        el('button', { class: 'ghost small', onclick: () => startEdit(n) }, 'Edit'),
        el('button', { class: 'danger small', onclick: () => deleteNote(n) }, 'Delete'))),
    el('div', { class: 'body' }, n.body),
    el('div', {}, ...n.tags.map((t) => el('span', { class: 'tag' }, '#' + t))),
    el('div', { class: 'meta' },
      [n.course_title, n.module_title].filter(Boolean).join(' › ') || 'Not linked to a course',
      ' · updated ' + formatDate(n.updated_at)))));
}

function resetNoteForm() {
  $('noteForm').reset();
  $('noteForm').elements.id.value = '';
  $('noteFormTitle').textContent = 'New note';
  $('cancelEdit').classList.add('hidden');
  loadModules('');
}

async function startEdit(note) {
  const f = $('noteForm').elements;
  f.id.value = note.id;
  f.title.value = note.title;
  f.body.value = note.body;
  f.tags.value = note.tags.join(', ');
  f.course_id.value = note.course_id ? String(note.course_id) : '';
  await loadModules(f.course_id.value, note.module_id);
  $('noteFormTitle').textContent = 'Edit note';
  $('cancelEdit').classList.remove('hidden');
  f.title.focus();
}

$('cancelEdit').addEventListener('click', resetNoteForm);

$('noteForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target.elements;
  const payload = {
    title: f.title.value,
    body: f.body.value,
    tags: f.tags.value.split(',').map((t) => t.trim()).filter(Boolean),
    course_id: f.course_id.value ? Number(f.course_id.value) : null,
    module_id: f.module_id.value ? Number(f.module_id.value) : null,
  };
  const id = f.id.value;
  try {
    await api(NOTES_API, id ? '/api/notes/' + id : '/api/notes', { method: id ? 'PUT' : 'POST', json: payload });
    toast(id ? 'Note updated' : 'Note saved');
    resetNoteForm();
    loadNotes();
  } catch (err) {
    toast(err.message, true);
  }
});

async function deleteNote(note) {
  if (!confirm('Delete the note "' + note.title + '"?')) return;
  try {
    await api(NOTES_API, '/api/notes/' + note.id, { method: 'DELETE' });
    toast('Note deleted');
    loadNotes();
  } catch (err) {
    toast(err.message, true);
  }
}

$('filterForm').addEventListener('submit', (e) => {
  e.preventDefault();
  loadNotes();
});

// ---------- certificates ----------

async function loadCertificates() {
  try {
    const certs = await api(NOTES_API, '/api/certificates');
    renderCertificates(certs);
  } catch (err) {
    toast(err.message, true);
  }
}

function renderCertificates(certs) {
  $('certCount').textContent = certs.length;
  const list = $('certList');
  if (!certs.length) {
    list.replaceChildren(el('li', { class: 'empty' }, 'No certificates yet.'));
    return;
  }
  list.replaceChildren(...certs.map((c) => el('li', {},
    el('div', { class: 'head' },
      el('span', { class: 'title' }, c.file_name),
      el('span', { class: 'actions' },
        el('button', { class: 'ghost small', onclick: () => downloadCertificate(c) }, 'Download'),
        el('button', { class: 'danger small', onclick: () => deleteCertificate(c) }, 'Delete'))),
    el('div', { class: 'meta' },
      (c.course_title || 'Not linked to a course') + ' · ' + formatSize(c.file_size) + ' · uploaded ' + formatDate(c.uploaded_at)))));
}

$('certForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = new FormData(e.target);
  if (!form.get('course_id')) form.delete('course_id');
  try {
    await api(NOTES_API, '/api/certificates', { method: 'POST', body: form });
    toast('Certificate uploaded');
    e.target.reset();
    loadCertificates();
  } catch (err) {
    toast(err.message, true);
  }
});

// The download needs the token, so fetch it and hand the browser a temporary link
async function downloadCertificate(cert) {
  try {
    const res = await fetch(NOTES_API + '/api/certificates/' + cert.id + '/download', {
      headers: { Authorization: 'Bearer ' + token },
    });
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      throw new Error((data && data.error) || 'Download failed (' + res.status + ')');
    }
    const url = URL.createObjectURL(await res.blob());
    const link = el('a', { href: url, download: cert.file_name });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (err) {
    toast(err.message, true);
  }
}

async function deleteCertificate(cert) {
  if (!confirm('Delete "' + cert.file_name + '"? The file is removed from storage too.')) return;
  try {
    await api(NOTES_API, '/api/certificates/' + cert.id, { method: 'DELETE' });
    toast('Certificate deleted');
    loadCertificates();
  } catch (err) {
    toast(err.message, true);
  }
}

// ---------- start ----------

async function start() {
  showApp();
  await loadMyCourses();
  await Promise.all([loadNotes(), loadCertificates()]);
}

if (token && me) start();

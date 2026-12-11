let currentUserEmail = '';
let token = '';
let profilePhoto = '';
let groups = [];

function el(id) { return document.getElementById(id); }
function value(id) { return el(id).value.trim(); }
function safe(text) {
  const div = document.createElement('div');
  div.textContent = text || '';
  return div.innerHTML;
}
async function api(url, method = 'GET', data) {
  const options = {method, headers: {'Content-Type': 'application/json', Authorization: token}};
  if (data) options.body = JSON.stringify(data);
  const res = await fetch(url, options);
  const text = await res.text();
  if (!res.ok) throw new Error(text);
  try { return JSON.parse(text); } catch { return text; }
}
async function run(action) {
  try { await action(); } catch (error) { toast(error.message); }
}
function toast(message) {
  el('toast').textContent = message;
  el('toast').classList.add('show');
  setTimeout(() => el('toast').classList.remove('show'), 2500);
}
function closeDrawer() { el('drawer').classList.remove('open'); }
function toggleDrawer() { el('drawer').classList.toggle('open'); }
function navigate(id) { show(id); }
function show(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  el(id).classList.add('active');
  closeDrawer();
  if (id === 'home') renderGroups();
  if (id === 'groups') renderJoined();
  if (id === 'groupsLeft') renderLeftGroups();
  if (id === 'profile') loadProfile();
  if (id === 'notifications') renderNotifications();
  if (token) updateBadge();
}
function register() { run(async () => {
  const email = value('regEmail');
  const password = el('regPass').value;
  if (!value('regName') || password !== el('regConfirm').value) throw new Error('Enter your name and matching passwords');
  await api('/users', 'POST', {name: value('regName'), email, password});
  el('verifyEmail').value = email;
  show('verify');
}); }
function verifyAccount() { run(async () => {
  await api('/users/verify', 'POST', {email: value('verifyEmail'), code: value('verifyCode')});
  el('loginEmail').value = value('verifyEmail');
  show('login'); toast('Account verified');
}); }
function login() { run(async () => {
  const email = value('loginEmail');
  try {
    const result = await api('/users/login', 'POST', {email, password: el('loginPassword').value});
    token = result.token; currentUserEmail = result.email;
    el('loginPassword').value = '';
    show('home');
  } catch (error) {
    if (error.message.includes('verification')) { el('verifyEmail').value = email; show('verify'); }
    throw error;
  }
}); }
function logout() { run(async () => {
  await api('/logout', 'POST', {});
  token = ''; currentUserEmail = ''; profilePhoto = ''; groups = [];
  show('login');
}); }
function userPath() { return '/users/' + encodeURIComponent(currentUserEmail); }
function cards(list, left = false) {
  return list.map(g => {
    const joined = g.members.includes(currentUserEmail);
    const admin = g.adminEmail === currentUserEmail;
    return `<div class="group-card"><div class="group-name">${safe(g.name)}</div><div class="group-meta">${g.members.length}/${g.maxMembers} members • ${safe(g.courseCode || g.hobby)}</div><p>${safe(g.description)}</p><div class="group-actions">${joined ? `<button class="leave-btn" onclick="leaveGroup(${g.id})">LEAVE</button><button class="secondary" onclick="viewAnnouncements(${g.id})">ANNOUNCEMENTS</button>` : `<button class="join-btn" onclick="joinGroup(${g.id})">${left ? 'REJOIN' : 'JOIN'}</button>`}${admin ? `<button class="secondary" onclick="announce(${g.id})">POST</button><button class="leave-btn" onclick="deleteGroup(${g.id})">DELETE</button>` : ''}</div></div>`;
  }).join('') || '<div class="empty">No groups found.</div>';
}
function renderGroups() { run(async () => {
  const q = value('searchInput');
  groups = await api(q ? '/groups/search?search=' + encodeURIComponent(q) : '/groups');
  const filter = value('filter');
  el('groupList').innerHTML = cards(groups.filter(g => filter === 'all' || (filter === 'course' ? g.courseCode : g.hobby)));
}); }
function renderJoined() { run(async () => { el('joinedList').innerHTML = cards(await api(userPath() + '/groups')); }); }
function renderLeftGroups() { run(async () => { el('leftList').innerHTML = cards(await api('/left-groups'), true); }); }
function refresh() { renderGroups(); renderJoined(); renderLeftGroups(); updateBadge(); }
function createGroup() { run(async () => {
  await api('/groups', 'POST', {name: value('groupName'), description: value('groupDesc'), courseCode: value('courseCode'), hobby: value('hobby'), maxMembers: Number(value('maxMembers'))});
  show('home'); toast('Group created');
}); }
function joinGroup(id) { run(async () => { await api('/groups/' + id + '/join', 'POST', {}); refresh(); toast('Joined group'); }); }
function leaveGroup(id) { run(async () => {
  const group = await api('/groups/' + id + '/members');
  let nextadminemail;
  if (group.admin === currentUserEmail && group.members.length > 1) {
    nextadminemail = prompt('Choose the next owner: ' + group.members.filter(e => e !== currentUserEmail).join(', '));
    if (!nextadminemail) return;
  }
  await api('/groups/' + id + '/leave', 'POST', {nextadminemail}); refresh(); toast('Left group');
}); }
function deleteGroup(id) { run(async () => { if (!confirm('Delete this group?')) return; await api('/groups/' + id, 'DELETE', {}); refresh(); }); }
function announce(id) { run(async () => { const message = prompt('Announcement'); if (!message) return; await api('/groups/' + id + '/announcements', 'POST', {message}); toast('Announcement posted'); updateBadge(); }); }
function viewAnnouncements(id) { run(async () => { const notes = await api('/groups/' + id + '/announcements'); alert(notes.map(n => n.message).join('\n\n') || 'No announcements'); }); }
function loadProfile() { run(async () => {
  const p = await api(userPath() + '/profile');
  el('profileName').value = p.name; el('profileEmail').textContent = p.email;
  el('profileAbout').value = p.about; el('profileInterests').value = p.hobbies.join(', ');
  el('verificationStatus').textContent = 'Verified'; profilePhoto = p.photo; displayPhoto();
  const joined = await api(userPath() + '/groups');
  el('profileGroups').innerHTML = joined.map(g => '<div>' + safe(g.name) + '</div>').join('');
}); }
function saveProfile() { run(async () => {
  await api(userPath() + '/profile', 'PUT', {name: value('profileName'), about: value('profileAbout'), hobbies: value('profileInterests').split(',').map(x => x.trim()).filter(Boolean), photo: profilePhoto}); toast('Profile saved');
}); }
function displayPhoto() { el('avatar').style.backgroundImage = profilePhoto ? 'url(' + profilePhoto + ')' : ''; el('avatar').textContent = profilePhoto ? '' : '◯'; }
function previewPhoto() {
  const file = el('photoInput').files[0];
  if (!file) return;
  if (!['image/png','image/jpeg','image/gif','image/webp'].includes(file.type) || file.size > 500 * 1024) return toast('Choose an image under 500 KB');
  const reader = new FileReader(); reader.onload = () => { profilePhoto = reader.result; displayPhoto(); }; reader.readAsDataURL(file);
}
function updatePassword() { run(async () => {
  const next = el('newPassword').value;
  if (next !== el('confirmNewPassword').value) throw new Error('Passwords do not match');
  await api('/password', 'PUT', {current: el('currentPassword').value, next});
  ['currentPassword','newPassword','confirmNewPassword'].forEach(id => el(id).value = ''); toast('Password updated');
}); }

function updateBadge() { run(async () => { const notes = await api(userPath() + '/notifications'); el('notifBadge').textContent = notes.filter(n => !n.read).length; }); }
function renderNotifications() { run(async () => {
  const notes = await api(userPath() + '/notifications');
  el('notificationList').innerHTML = notes.slice().reverse().map(n => `<div class="notification ${n.read ? '' : 'unread'}"><div><b>${safe(n.title)}</b><p>${safe(n.message)}</p></div></div>`).join('') || '<div class="empty">No notifications yet.</div>';
  for (const n of notes) if (!n.read) await api('/notifications/' + n.id + '/read', 'PUT', {});
  updateBadge();
}); }

function sendReset() { run(async () => {
  const result = await api('/users/reset-request', 'POST', {email: value('forgotEmail')});
  toast(result);
}); }
function resetPassword() { run(async () => {
  const password = el('resetPassword').value;
  if (password !== el('resetConfirm').value) throw new Error('Passwords must match');
  await api('/users/reset-password', 'POST', {email: value('forgotEmail'), code: value('resetCode'), password});
  el('resetPassword').value = ''; el('resetConfirm').value = ''; el('resetCode').value = '';
  show('login'); toast('Password reset successfully');
}); }
function resendCode() { run(async () => {
  toast(await api('/users/resend', 'POST', {email: value('verifyEmail')}));
}); }

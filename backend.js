require('dotenv').config();
const nodemailer = require('nodemailer');


const express = require('express');
const path = require('path');
const fs = require('fs');
const bcrypt = require('bcrypt');
const crypto = require('crypto');

const app = express();
const mailer = nodemailer.createTransport({
  service: 'gmail',
  auth: {user: process.env.EMAIL_USER, pass: process.env.EMAIL_PASS}
});
const requests = new Map();
const resetCodes = new Map();
const verificationAttempts = new Map();
function allowed(req, action) {
  const key = req.ip + ':' + action;
  const now = Date.now();
  let entry = requests.get(key);
  if (!entry || entry.until < now) entry = {count: 0, until: now + 600000};
  entry.count++;
  requests.set(key, entry);
  return entry.count <= 10;
}
function codeHash(code) {
  return crypto.createHash('sha256').update(code).digest('hex');
}
async function sendCode(email, code, subject) {
  await mailer.sendMail({from: process.env.EMAIL_USER, to: email, subject,
    text: 'Your UNT Group Finder code is ' + code + '. It expires in 10 minutes.'});
}

app.use(express.json({limit: '1mb'}));
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'index2.html')));
app.get('/script.js', (req, res) => res.sendFile(path.join(__dirname, 'script.js')));
app.get('/style.css', (req, res) => res.sendFile(path.join(__dirname, 'style.css')));
const sessions = new Map();
app.use((req, res, next) => {
  if (req.method === 'POST' && ['/users', '/users/verify', '/users/login', '/users/reset-request', '/users/reset-password', '/users/resend'].includes(req.path)) return next();
  const email = sessions.get(req.headers.authorization);
  if (!email) return res.status(401).send('Please log in');
  req.email = email;
  if (req.body) {
    req.body.email = email;
    req.body.adminemail = email;
  }
  if (req.path.startsWith('/users/') && decodeURIComponent(req.path.split('/')[2]).toLowerCase() !== email.toLowerCase()) return res.status(403).send('Access denied');
  next();
});
const dataFile = path.join(__dirname, 'data.json');
let data = {};
if (fs.existsSync(dataFile)) {
  data = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
}
const users = data.users || [];
const groups = data.groups || [];
const announcements = data.announcements || [];
const notifications = data.notifications || [];
let nextAnnouncementId = data.nextAnnouncementId || 1;
let nextNotificationId = data.nextNotificationId || 1;
let nextGroupId = data.nextGroupId || 1;

function saveData() {
  const data = {users, groups, announcements, notifications, nextAnnouncementId, nextNotificationId, nextGroupId};
  fs.writeFileSync(dataFile + '.tmp', JSON.stringify(data, null, 2), {mode: 0o600});
  fs.renameSync(dataFile + '.tmp', dataFile);
}

app.use((req, res, next) => {
  if (['POST', 'PUT', 'DELETE'].includes(req.method)) {
    const send = res.send;
    let saved = false;
    res.send = function(body) {
      if (!saved && res.statusCode >= 200 && res.statusCode < 300) {
        saved = true;
        try {
          saveData();
        } catch (error) {
          console.error('Could not save data:', error.message);
          res.status(500);
          return send.call(this, 'Could not save data');
        }
      }
      return send.call(this, body);
    };
  }
  next();
});

app.get('/users', (req, res) => {
  return res.status(403).send('Access denied');
res.json(users.map(user => ({
email: user.email,
verified: user.verified
})));
});
    

app.post('/users', async (req, res) => {
  try {
    if (!allowed(req, 'register')) return res.status(429).send('Try again later');
    const email = req.body.email;
    const password = req.body.password;

    if (!email || !password) {
    return res.status(400).send('Email or password missing');
    }

    if (typeof email !== 'string' || typeof password !== 'string') {
    return res.status(400).send('Only strings accepted');
    }

    if (password.length < 10) {
    return res.status(400).send('Password must be at least 10 characters');
    }

    const emailmatch = /^[^\s@]+@(my\.)?unt\.edu$/i;

    if (!emailmatch.test(email)) {
    return res.status(400).send('Only UNT email allowed');
    }

    const previousUser = users.find(
    user => user.email.toLowerCase() === email.toLowerCase()
    );

    if (previousUser) {
    return res.status(409).send('User already exists');
    }

    const salt = await bcrypt.genSalt();
    const hashedPassword = await bcrypt.hash(password, salt);

    const verificationcode = crypto.randomInt(10000, 100000).toString();

    const user = {
    email: email,
    name: typeof req.body.name === 'string' ? req.body.name.trim() : '',
    password: hashedPassword,
    verified: false,
    verificationcode: codeHash(verificationcode),
    verificationExpires: Date.now() + 600000
    };

    await sendCode(email, verificationcode, 'UNT Group Finder Verification');
    if (users.some(u => u.email.toLowerCase() === email.toLowerCase())) return res.status(409).send('User already exists');
    users.push(user);

    res.status(201).send('Please enter the veriifcation code');

  } catch (error) {
    res.status(500).send('Registration failed');
  }
});


app.post('/users/verify', (req, res) => {
  const email = req.body.email;
  const code = req.body.code;
  if (
  typeof code !== 'string' && typeof code !== 'number'
  ){
  return res.status(400).send('Invalid verification code');
  }

  const enteredCode = String(code);

  if (typeof email !== 'string' || email.trim() === '') {
  return res.status(400).send('Email and code are required');
  }

  const user = users.find(user => user.email.toLowerCase() === email.toLowerCase()
  );

  if (!user) {
  return res.status(404).send('User not found');
  }

  if (user.verified) {
  return res.status(400).send('Account already verified');
  }

  if (!allowed(req, 'verify')) return res.status(429).send('Try again later');
  if (!user.verificationExpires || Date.now() > user.verificationExpires) return res.status(400).send('Code expired. Request a new code');
  const attempts = (verificationAttempts.get(user.email) || 0) + 1;
  verificationAttempts.set(user.email, attempts);
  if (attempts > 5) return res.status(429).send('Request a new code');
  if (user.verificationcode !== codeHash(enteredCode)) {
  return res.status(400).send('Incorrect verification code');
  }

  user.verified = true;
  user.verificationcode = null;
  user.verificationExpires = null;
  verificationAttempts.delete(user.email);

  res.send('Email verified successfully');
});


app.post('/users/login', async (req, res) => {
  try {
    const email = req.body.email;
    const password = req.body.password;

    if (!email || !password) {
    return res.status(400).send('Email and password required');
    }

    if (typeof email !== 'string' || typeof password !== 'string') {
    return res.status(400).send('Invalid email or password');
    }

    const user = users.find(user => user.email.toLowerCase() === email.toLowerCase()
    );

    if (!user) {
    return res.status(401).send('Invalid credentials');
    }

    const passwordMatches = await bcrypt.compare(password,user.password);

    if (!passwordMatches) {
    return res.status(401).send('Invalid credentials');
    }

    if (!user.verified) {
    return res.status(403).send('Please try the verification code again');
    }

    const token = crypto.randomBytes(32).toString('hex');
    sessions.set(token, user.email);
    res.json({token, email: user.email});

  } catch (error) {
    res.status(500).send('Login failed');
  }
});


app.post('/groups', (req, res) => {
  const name = req.body.name;
  const description = req.body.description;
  const courseCode = req.body.courseCode;
  const hobby = req.body.hobby;
  let maxMembers = req.body.maxMembers;
  if (maxMembers == null) {
  maxMembers = 30;}
  const adminemail = req.body.adminemail;

  if (typeof name !== 'string' || typeof description !== 'string' || !name.trim() || !description.trim() || !adminemail || (courseCode && typeof courseCode !== 'string') || (hobby && typeof hobby !== 'string')) {
  return res.status(400).send('Some fields are missing');
  }

  if (!courseCode && !hobby) {
  return res.status(400).send('Enter either course code or hobby');
  }

  if (courseCode && hobby) {
  return res.status(400).send('You cannot chose both at same time');
  }

  if (!Number.isInteger(maxMembers) ||maxMembers < 1 || maxMembers > 30) {
  return res.status(400).send('Member minumum = 1 and maximum = 30');
  }
  const emailmatch = /^[^\s@]+@(my\.)?unt\.edu$/i;

  if (!emailmatch.test(adminemail)) {
  return res.status(400).send('Admin must have a UNT email');
  }

  const admin = users.find(
  user => user.email.toLowerCase() === adminemail.toLowerCase()
  );

  if (!admin || !admin.verified) {
  return res.status(403).send('Verified account required');
  }

  const group = {
  id: nextGroupId++,
  name,
  description,
  courseCode: courseCode || null,
  hobby: hobby || null,
  maxMembers,
  adminEmail: admin.email,
  members: [admin.email]
  };

  groups.push(group);

  res.status(201).json({
  message: 'GROUP CREATED',
  group: group
  });
});

app.get('/groups', (req, res) => {
  res.json(groups);
});


app.get('/groups/search', (req, res) => {
  const search = req.query.search;

  if (!search || typeof search !== 'string') {
  return res.status(400).send('Search term required');
  }

  if (search.trim() === '') {
  return res.status(400).send('Search cannot be empty');
  }

  let results = [];
  let searchText = search.toLowerCase();

  for (let i = 0; i < groups.length; i++) {
  let group = groups[i];
  let found = false;
  if (group.name.toLowerCase().includes(searchText)) {
  found = true;
  }

  if (group.courseCode) {
  if (group.courseCode.toLowerCase().includes(searchText)) {
  found = true;
  }
  }

  if (group.hobby) {
  if (group.hobby.toLowerCase().includes(searchText)) {
  found = true;
  }
  }

  
  if (found === true) {
  results.push(group);
  }}

  res.json(results);
});

app.get('/users/:email/groups', (req, res) => {
  const email = req.params.email;

  const user = users.find(
  user => user.email.toLowerCase() === email.toLowerCase()
  );

  if (!user || !user.verified) {
  return res.status(404).send('Verified user not found');
  }

  const joinedGroups = groups.filter(group =>
  group.members.includes(user.email)
  );

  res.json(joinedGroups);
});

app.get('/groups/:id/members', (req, res) => {
  const groupId = parseInt(req.params.id);

  const group = groups.find(group => group.id === groupId);

  if (!group) {
  return res.status(404).send('Group not found');
  }

  res.json({
  groupName: group.name,
  admin: group.adminEmail,
  members: group.members,
  totalMembers: group.members.length
  });
});


app.post('/groups/:id/join', (req, res) => {
  const groupId = parseInt(req.params.id);
  const group = groups.find(group => group.id === groupId);
  const email = req.body.email;

  if (!group) {
  return res.status(404).send('Group not found');
  }
  const emailmatch = /^[^\s@]+@(my\.)?unt\.edu$/i;

  if (!emailmatch.test(email)) {
  return res.status(400).send('UNT EMAIL required');
  }

  const user = users.find(
  user => user.email.toLowerCase() === email.toLowerCase()
  );

  if (!user || !user.verified) {
  return res.status(403).send('Verified account required');
  }

  if (group.members.includes(user.email)) {
  return res.status(409).send('Already a member');
  }

  if (group.members.length >= group.maxMembers) {
  return res.status(409).send('Group is full');
  }

  group.members.push(user.email);
  notify(user.email, "Joined group", group.name);
  user.leftGroups = (user.leftGroups || []).filter(id => id !== groupId);

  res.send('Joined group successfully');
  
});




app.post('/groups/:id/leave', (req, res) => {
  const groupId = parseInt(req.params.id);
  const email = req.body.email;
  const nextadminemail = req.body.nextadminemail;

  
  let group = null;
  for (let i = 0; i < groups.length; i++) {
  if (groups[i].id == groupId) {
  group = groups[i];
  break;
  }
  }
  if (group === null) {
  return res.status(404).send('Group not found');
  }
  if (typeof email != 'string') {
    return res.status(400).send('Email required');
  }

  
  let memberIndex = -1;
  for (let i = 0; i < group.members.length; i++) {
  if (group.members[i].toLowerCase() == email.toLowerCase()) {
  memberIndex = i;
  break;
  }
  }

  if (memberIndex == -1) {
  return res.status(400).send('Not a group member');
  }

  
  let isAdmin = false;
  if (group.adminEmail.toLowerCase() == email.toLowerCase()) {
    isAdmin = true;
  }

  
  if (isAdmin && group.members.length > 1) {
  if (nextadminemail) {
  if (typeof nextadminemail != 'string') {
  return res.status(400).send('Invalid next owner');
  }

  let selectedMember = null;
  for (let i = 0; i < group.members.length; i++) {
  if (group.members[i].toLowerCase() == nextadminemail.toLowerCase()) {
  selectedMember = group.members[i];
  break;
  }
  }

  if (selectedMember == null ||
  selectedMember.toLowerCase() == email.toLowerCase()) {
  return res.status(400).send('Choose another group member');
  }

  group.adminEmail = selectedMember;
  } else {
      
  for (let i = 0; i < group.members.length; i++) {
  if (group.members[i].toLowerCase() != email.toLowerCase()) {
  group.adminEmail = group.members[i];
  break;
  }
  }
  }
  }

  
  group.members.splice(memberIndex, 1);
  const user = users.find(u => u.email === req.email);
  user.leftGroups = [...new Set([...(user.leftGroups || []), groupId])];
  notify(req.email, "Left group", group.name);

  
  if (group.members.length === 0) {
  groups.splice(groups.indexOf(group), 1);
  return res.send('Group deactivated');
  }

  res.json({
  message: 'Left group successfully',
  newAdmin: group.adminEmail
  });
});

app.delete('/groups/:id', (req, res) => {
  const groupId = parseInt(req.params.id);
  const adminemail = req.body.adminemail;

  const group = groups.find(
  group => group.id === groupId
  );

  if (!group) {
  return res.status(404).send('Group not found');
  }

  if (typeof adminemail !== 'string') {
  return res.status(400).send('Admin email required');
  }

  if (group.adminEmail.toLowerCase() !== adminemail.toLowerCase()) {
  return res.status(403).send('Only group admin can delete');
  }

  const groupIndex = groups.indexOf(group);

  groups.splice(groupIndex, 1);

  res.send('Group deleted successfully');
  });








  



app.get('/users/:email/profile', (req, res) => {
  const email = req.params.email;

  const user = users.find(
  user => user.email.toLowerCase() === email.toLowerCase()
  );

  if (!user || !user.verified) {
  return res.status(404).send('Verified user not found');
  }

  res.json({
  email: user.email,
  name: user.name || '',
  hobbies: user.hobbies || [],
   about: user.about || '',
   photo: user.photo || ''
  });
});

  
app.put('/users/:email/profile', (req, res) => {
  const email = req.params.email;
  const name = req.body.name;
  const hobbies = req.body.hobbies;

  
  let foundUser = null;
  for (let i = 0; i < users.length; i++) {
  if (users[i].email.toLowerCase() == email.toLowerCase()) {
  foundUser = users[i];
  break;
  }
  }

  
  if (foundUser == null || foundUser.verified == false) {
  return res.status(404).send('Verified user not found');
  }

  
  if (typeof name != 'string' || name.trim() == '') {
  return res.status(400).send('Valid name required');
  }

  
  if (!Array.isArray(hobbies)) {
  return res.status(400).send('Hobbies must in strings');
  }

  for (let i = 0; i < hobbies.length; i++) {
  if (typeof hobbies[i] != 'string') {
  return res.status(400).send('Hobbies must be in strings');
  }
  }

  
  foundUser.name = name.trim();
  foundUser.hobbies = hobbies;
   foundUser.about = typeof req.body.about === 'string' ? req.body.about : '';
   foundUser.photo = typeof req.body.photo === 'string' && /^data:image\/(png|jpeg|gif|webp);base64,/.test(req.body.photo) ? req.body.photo : '';

  res.json({
  message: 'Profile updated successfully',
  name: foundUser.name,
  hobbies: foundUser.hobbies
  });
});

app.post('/groups/:id/announcements', (req, res) => {
  const groupId = parseInt(req.params.id);
  const adminemail = req.body.adminemail;
  const message = req.body.message;

  
  let foundGroup = null;
  for (let i = 0; i < groups.length; i++) {
  if (groups[i].id == groupId) {
  foundGroup = groups[i];
  break;
  }
  }

  if (foundGroup == null) {
  return res.status(404).send('Group not found');
  }

  
  if (typeof adminemail != 'string') {
  return res.status(400).send('Admin email required');
  }

  if (foundGroup.adminEmail.toLowerCase() != adminemail.toLowerCase()) {
  return res.status(403).send('Only group admin can post announcements');
  }

  
  if (typeof message != 'string' || message.trim() == '') {
  return res.status(400).send('Announcement message required');
  }

  
  const announcement = {
  id: nextAnnouncementId,
  groupId: foundGroup.id,
  message: message.trim(),
  createdBy: foundGroup.adminEmail,
  createdAt: new Date()
  };

  nextAnnouncementId++;
  announcements.push(announcement);
foundGroup.members.forEach(memberEmail => {
    notifications.push({
        id: nextNotificationId++,
        email: memberEmail,
        title: `Announcement in ${foundGroup.name}`,
        message: message.trim(),
        read: false,
        createdAt: new Date()
    });
});

  res.status(201).json({
  message: 'Announcement successful',
  announcement: announcement
  });
});


app.get('/groups/:id/announcements', (req, res) => {
  const groupId = parseInt(req.params.id);

  const group = groups.find(group => group.id === groupId);

  if (!group) {
  return res.status(404).send('Group not found');
  }

  if (!group.members.includes(req.email)) return res.status(403).send('Join the group first');
  const results = announcements.filter(announcement => announcement.groupId === groupId
  );

  res.json(results);
});


app.get('/users/:email/notifications', (req, res) => {
  const email = req.params.email;

  const user = users.find(
  user => user.email.toLowerCase() === email.toLowerCase()
  );

  if (!user || !user.verified) {
  return res.status(404).send('Verified user not found');
  }

  const results = notifications.filter(
  notification => notification.email.toLowerCase() === email.toLowerCase()
  );

  res.json(results);
});

app.put('/notifications/:id/read', (req, res) => {
  const id = parseInt(req.params.id);
  const email = req.body.email;

  if (typeof email != 'string') {
  return res.status(400).send('Email required');
  }

  let note = null;
  for (let i = 0; i < notifications.length; i++) {
  if (notifications[i].id == id) {
  note = notifications[i];
  break;
  }
  }

  if (note == null) {
  return res.status(404).send('Notification not found');
  }

  if (note.email.toLowerCase() != email.toLowerCase()) {
  return res.status(403).send('Not your notification');
  }

  note.read = true;

  res.json({
  message: 'Notification was read',
  notification: note
  });
});



function notify(email, title, message) {
  notifications.push({id: nextNotificationId++, email, title, message, read: false, createdAt: new Date()});
}
app.post('/logout', (req, res) => {
  sessions.delete(req.headers.authorization);
  res.send('Logged out');
});
app.get('/left-groups', (req, res) => {
  const user = users.find(u => u.email === req.email);
  res.json(groups.filter(g => (user.leftGroups || []).includes(g.id)));
});
app.put('/password', async (req, res) => {
  const user = users.find(u => u.email === req.email);
  const {current, next} = req.body;
  if (typeof current !== 'string' || typeof next !== 'string' || next.length < 10) return res.status(400).send('Password must have at least 10 characters');
  if (!await bcrypt.compare(current, user.password)) return res.status(400).send('Incorrect current password');
  user.password = await bcrypt.hash(next, 10);
  res.send('Password updated');
});
app.post('/users/resend', async (req, res) => {
  if (!allowed(req, 'resend')) return res.status(429).send('Try again later');
  const email = req.body.email;
  if (typeof email !== 'string') return res.status(400).send('Email required');
  const user = users.find(u => u.email.toLowerCase() === email.toLowerCase());
  if (!user || user.verified) return res.send('If an unverified account exists, a code will be sent');
  const code = crypto.randomInt(10000, 100000).toString();
  try {
    await sendCode(user.email, code, 'UNT Group Finder Verification');
    user.verificationcode = codeHash(code);
    user.verificationExpires = Date.now() + 600000;
    verificationAttempts.delete(user.email);
    res.send('If an unverified account exists, a code will be sent');
  } catch (error) { res.status(500).send('Could not send email'); }
});
app.post('/users/reset-request', async (req, res) => {
  if (!allowed(req, 'reset-request')) return res.status(429).send('Try again later');
  const email = req.body.email;
  if (typeof email !== 'string') return res.status(400).send('Email required');
  const user = users.find(u => u.email.toLowerCase() === email.toLowerCase() && u.verified);
  if (user) {
    const code = crypto.randomInt(100000, 1000000).toString();
    try {
      await sendCode(user.email, code, 'UNT Group Finder Password Reset');
      resetCodes.set(user.email, {hash: codeHash(code), expires: Date.now() + 600000, attempts: 0});
    } catch (error) { return res.status(500).send('Could not send email'); }
  }
  res.send('If a verified account exists, a code will be sent');
});
app.post('/users/reset-password', async (req, res) => {
  if (!allowed(req, 'reset-password')) return res.status(429).send('Try again later');
  const {email, code, password} = req.body;
  if (typeof email !== 'string' || typeof code !== 'string' || typeof password !== 'string' || password.length < 10) return res.status(400).send('Enter a valid code and password of at least 10 characters');
  const user = users.find(u => u.email.toLowerCase() === email.toLowerCase() && u.verified);
  const reset = user && resetCodes.get(user.email);
  if (!reset || reset.expires < Date.now() || reset.attempts >= 5) return res.status(400).send('Invalid or expired code');
  reset.attempts++;
  if (reset.hash !== codeHash(code)) return res.status(400).send('Invalid or expired code');
  resetCodes.delete(user.email);
  try {
    user.password = await bcrypt.hash(password, 10);
    for (const [token, owner] of sessions) if (owner === user.email) sessions.delete(token);
    res.send('Password reset successfully');
  } catch (error) { res.status(500).send('Password reset failed'); }
});
app.listen(3005, () => {
console.log('Status RUNNING ON PORT 3005');
});

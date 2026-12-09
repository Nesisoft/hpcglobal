/**
 * The Monday summary: last week's attendance to each HOD (their
 * department) and the office (the whole church), once a week, only to
 * phones with reminders on.
 */
const test   = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, makeWorker, makeDepartment } = require('./helpers');

let prisma, sendWeeklyDigests, digestWeek;

// Monday 7 December 2026, 09:00 in Accra: the summary of 30 Nov – 6 Dec.
const MONDAY = new Date('2026-12-07T09:00:00Z');
const at = (key, hhmm) => new Date(`${key}T${hhmm}:00Z`);
const KEYS = { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' };
let seq = 0;
const phone = (w) => prisma.pushSubscription.create({ data: { workerId: w.id, endpoint: `https://fcm.googleapis.com/fcm/send/d${++seq}`, ...KEYS } });

function recorder() {
  const calls = [];
  return { calls, send: async (sub, payload) => { calls.push({ sub, payload }); return 'sent'; } };
}

let ushers, media, hod, esi, kojo, mediaHod, admin, quietHod;

test.before(async () => {
  ({ prisma } = loadApp('digest'));
  ({ sendWeeklyDigests, digestWeek } = require('../src/lib/digest'));
  ushers = await makeDepartment(prisma, 'Ushers');
  media = await makeDepartment(prisma, 'Media');
  const quiet = await makeDepartment(prisma, 'Protocol');
  hod = await makeWorker(prisma, { departmentId: ushers.id, isHod: true, firstName: 'Ama', lastName: 'Hod' });
  esi = await makeWorker(prisma, { departmentId: ushers.id, firstName: 'Esi', lastName: 'Mensah' });
  kojo = await makeWorker(prisma, { departmentId: ushers.id, firstName: 'Kojo', lastName: 'Asante' });
  mediaHod = await makeWorker(prisma, { departmentId: media.id, isHod: true, firstName: 'Yaw' });
  quietHod = await makeWorker(prisma, { departmentId: quiet.id, isHod: true, firstName: 'Kwesi' });
  admin = await makeWorker(prisma, { role: 'ADMIN', firstName: 'Fred' });
  await prisma.worker.updateMany({ data: { approvedAt: new Date('2026-11-01T10:00:00Z') } });
  await phone(hod); await phone(admin); await phone(quietHod);   // Media's HOD has reminders off

  const service = await prisma.service.create({ data: { name: 'Sunday', recurrence: 'NONE', startTime: '07:30', endTime: '13:30' } });
  const session = (key) => prisma.serviceSession.create({
    data: { serviceId: service.id, date: new Date(`${key}T00:00:00Z`), startsAt: at(key, '07:30'), endsAt: at(key, '13:30'), custom: true },
  });
  const lastSunday = await session('2026-12-06');
  const before = await session('2026-11-29');   // the week before: not in this summary
  const came = (w, s, status = 'ON_TIME') => prisma.attendance.create({ data: { workerId: w.id, sessionId: s.id, method: 'GPS', clockInAt: s.startsAt, status } });
  await came(hod, lastSunday);
  await came(esi, lastSunday, 'LATE');
  await came(kojo, before);   // absent last Sunday
  await came(quietHod, lastSunday);
});
test.after(async () => { await prisma.$disconnect(); });

test('only from Monday 08:00 to the end of Tuesday', () => {
  assert.equal(digestWeek(new Date('2026-12-06T20:00:00Z')), null, 'Sunday');
  assert.equal(digestWeek(new Date('2026-12-07T07:59:00Z')), null, 'Monday before eight');
  assert.deepEqual(digestWeek(MONDAY), { from: '2026-11-30', to: '2026-12-06' });
  assert.deepEqual(digestWeek(new Date('2026-12-08T22:00:00Z')), { from: '2026-11-30', to: '2026-12-06' }, 'Tuesday catches up');
  assert.equal(digestWeek(new Date('2026-12-09T09:00:00Z')), null, 'Wednesday is too late');
});

test('each HOD gets their department’s week; the office gets the church’s; once', async () => {
  assert.equal((await sendWeeklyDigests(prisma, { now: new Date('2026-12-07T07:00:00Z'), send: recorder().send })).sent, 0);

  const r = recorder();
  const results = await Promise.all([1, 2].map(() => sendWeeklyDigests(prisma, { now: MONDAY, send: r.send })));
  const toHod = r.calls.filter((c) => c.sub.workerId === hod.id);
  assert.equal(toHod.length, 1, 'once, though two servers checked at once');
  assert.equal(toHod[0].payload.title, 'Ushers last week: 67%', 'two of the three came');
  assert.equal(toHod[0].payload.body, '1 absent: Kojo Asante. 1 late arrival.');
  assert.equal(toHod[0].payload.url, '/department?tab=report');

  const toOffice = r.calls.filter((c) => c.sub.workerId === admin.id);
  assert.equal(toOffice.length, 1);
  assert.match(toOffice[0].payload.title, /^HPC workers last week: \d+%$/);
  assert.match(toOffice[0].payload.body, /Lowest: /);

  assert.equal(r.calls.filter((c) => c.sub.workerId === quietHod.id)[0].payload.body, 'Everyone expected came — well done.');
  assert.ok(!r.calls.some((c) => c.sub.workerId === mediaHod.id), 'reminders off: nothing sent');
  assert.equal(results[0].sent + results[1].sent, r.calls.length);

  const later = recorder();
  await sendWeeklyDigests(prisma, { now: new Date('2026-12-08T10:00:00Z'), send: later.send });
  assert.equal(later.calls.length, 0, 'not again on Tuesday');
});

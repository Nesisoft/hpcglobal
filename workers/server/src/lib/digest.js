const { WITH_DEPARTMENT } = require('../middleware/auth');
const { todayKey, addDays, weekdayOf, dateOnly } = require('./time');
const { buildReport, byDepartment, weekOf } = require('./reports');
const push = require('./push');

/**
 * The Monday summary: last week's attendance on the phones of each head of
 * department (their department) and of the office (the whole church), so
 * nobody has to remember to look. Only to people with reminders switched on.
 *
 * Sent from Monday 08:00 until the end of Tuesday — whenever the app is next
 * used, or the scheduler calls — once per department per week (WeeklyDigest).
 */

const FROM_HOUR = 8;

/** The week to sum up now — { from, to } (Monday to Sunday) — or null outside the sending window. */
function digestWeek(now = new Date()) {
  const today = todayKey(now);
  const day = weekdayOf(today);   // 0 Sunday … 6 Saturday
  if (day !== 1 && day !== 2) return null;
  if (day === 1 && now.getUTCHours() < FROM_HOUR) return null;
  const monday = weekOf(today);
  return { from: addDays(monday, -7), to: addDays(monday, -1) };
}

const pct = (rate) => `${Math.round(rate)}%`;

/** "Esi Mensah, Kojo Asante and 3 more". */
function names(list, show = 3) {
  if (list.length <= show) return list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}` : list[0];
  return `${list.slice(0, show).join(', ')} and ${list.length - show} more`;
}

function departmentMessage(name, report) {
  const absent = report.rows.filter((r) => r.absent > 0)
    .sort((a, b) => b.absent - a.absent || a.worker.name.localeCompare(b.worker.name));
  const late = report.totals.late + report.totals.veryLate;
  const parts = [absent.length ? `${absent.length} absent: ${names(absent.map((r) => r.worker.name))}.` : 'Everyone expected came — well done.'];
  if (late) parts.push(`${late} late arrival${late === 1 ? '' : 's'}.`);
  return { title: `${name} last week: ${pct(report.totals.rate)}`, body: parts.join(' '), url: '/department?tab=report' };
}

function churchMessage(report) {
  const departments = byDepartment(report.rows).filter((d) => d.rate != null).sort((a, b) => a.rate - b.rate);
  const lowest = departments.slice(0, 2).map((d) => `${d.name} ${pct(d.rate)}`);
  const body = [
    lowest.length ? `Lowest: ${lowest.join(', ')}.` : null,
    `${report.totals.absent} absence${report.totals.absent === 1 ? '' : 's'} in all.`,
  ].filter(Boolean).join(' ');
  return { title: `HPC workers last week: ${pct(report.totals.rate)}`, body, url: '/admin' };
}

/** Claim a summary for this week; false if it has gone already (here or on another server). */
async function claim(db, scope, from) {
  try {
    await db.weeklyDigest.create({ data: { scope, weekStart: dateOnly(from) } });
    return true;
  } catch (err) {
    if (err.code === 'P2002') return false;
    throw err;
  }
}

async function deliver(db, people, payload, send) {
  let sent = 0;
  for (const person of people) {
    for (const sub of person.pushSubscriptions) {
      const result = await send(sub, payload);
      if (result === 'gone') await db.pushSubscription.deleteMany({ where: { id: sub.id } });
      if (result === 'sent') sent += 1;
    }
  }
  return sent;
}

async function sendWeeklyDigests(db, { now = new Date(), send = push.sendPush } = {}) {
  if (send === push.sendPush && !push.configure()) return { configured: false, sent: 0 };
  const week = digestWeek(now);
  if (!week) return { configured: true, week: null, sent: 0 };
  const withPhones = { status: 'ACTIVE', pushSubscriptions: { some: {} } };
  const [hods, admins] = await Promise.all([
    db.worker.findMany({ where: { ...withPhones, isHod: true, department: { active: true } }, include: { pushSubscriptions: true } }),
    db.worker.findMany({ where: { ...withPhones, role: { in: ['ADMIN', 'SUPER_ADMIN'] } }, include: { pushSubscriptions: true } }),
  ]);

  let sent = 0;
  const departments = new Map();
  for (const h of hods) departments.set(h.departmentId, [...(departments.get(h.departmentId) ?? []), h]);
  for (const [departmentId, heads] of departments) {
    if (!(await claim(db, `department:${departmentId}`, week.from))) continue;
    const members = await db.worker.findMany({ where: { departmentId, status: 'ACTIVE' }, include: WITH_DEPARTMENT });
    const report = await buildReport(db, { ...week, workers: members, now });
    if (report.totals.rate == null) continue;   // nothing was expected of them last week
    sent += await deliver(db, heads, departmentMessage(members[0].department.name, report), send);
  }

  if (admins.length && await claim(db, 'church', week.from)) {
    const everyone = await db.worker.findMany({ where: { status: 'ACTIVE' }, include: WITH_DEPARTMENT });
    const report = await buildReport(db, { ...week, workers: everyone, now });
    if (report.totals.rate != null) sent += await deliver(db, admins, churchMessage(report), send);
  }
  return { configured: true, week, sent };
}

module.exports = { sendWeeklyDigests, digestWeek, departmentMessage, churchMessage };

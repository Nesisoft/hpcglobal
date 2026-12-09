/**
 * Keeping less about people for less long. A clock-in's exact position
 * (and the phone's stated accuracy) is kept for a while in case of a
 * question — "I was at church" — and then cleared; the distance from the
 * venue, which is all the app shows, stays. The log of QR codes scanned,
 * with internet addresses, is needed for an hour (the wrong-code limit)
 * and kept no longer than the positions. Runs with the daily job.
 */

const KEEP_DAYS = 90;

async function forgetOldDetails(db, now = new Date()) {
  const before = new Date(now.getTime() - KEEP_DAYS * 864e5);
  const [positions, scans, refusals] = await Promise.all([
    db.attendance.updateMany({
      where: {
        clockInAt: { lt: before },
        OR: [
          { clockInLat: { not: null } }, { clockInLng: { not: null } }, { clockInAccuracy: { not: null } },
          { clockOutLat: { not: null } }, { clockOutLng: { not: null } }, { clockOutAccuracy: { not: null } },
        ],
      },
      data: {
        clockInLat: null, clockInLng: null, clockInAccuracy: null, clockOutLat: null, clockOutLng: null, clockOutAccuracy: null,
      },
    }),
    db.qrScan.deleteMany({ where: { createdAt: { lt: before } } }),
    db.clockRefusal.deleteMany({ where: { createdAt: { lt: before } } }),
  ]);
  return { positions: positions.count, scans: scans.count, refusals: refusals.count };
}

module.exports = { forgetOldDetails, KEEP_DAYS };

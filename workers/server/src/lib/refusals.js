/**
 * Clock-ins and outs that didn't happen, and what they add up to — so the
 * office can see whether GPS works at the venue, and whether a radius needs
 * widening, from evidence rather than complaints.
 */

/** Note a refusal. Never fails the request it belongs to. */
async function logRefusal(db, { workerId, sessionId, action, reason, distanceM, allowedM, accuracyM }) {
  try {
    await db.clockRefusal.create({
      data: {
        workerId: workerId ?? null,
        sessionId: sessionId ?? null,
        action: action === 'out' ? 'OUT' : 'IN',
        reason,
        distanceM: Number.isFinite(distanceM) ? Math.round(distanceM) : null,
        allowedM: Number.isFinite(allowedM) ? Math.round(allowedM) : null,
        accuracyM: Number.isFinite(accuracyM) ? Math.round(accuracyM) : null,
      },
    });
  } catch (err) {
    console.error('[refusal log]', err?.message || err);
  }
}

const median = (values) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
};

// A phone that says it is only accurate to more than this is guessing.
const POOR_ACCURACY_M = 100;

/**
 * Since `since`: how many refusals, of how many people, for which reasons;
 * for "too far", how far beyond the limit and how accurate the phones were;
 * and how many of those people did get in to that service in the end.
 */
async function refusalSummary(db, { since }) {
  const rows = await db.clockRefusal.findMany({ where: { createdAt: { gte: since } } });
  const byReason = new Map();
  for (const r of rows) byReason.set(r.reason, (byReason.get(r.reason) ?? 0) + 1);

  const tooFar = rows.filter((r) => r.reason === 'TOO_FAR');
  const beyond = tooFar.filter((r) => r.distanceM != null && r.allowedM != null).map((r) => r.distanceM - r.allowedM);
  const accuracies = tooFar.filter((r) => r.accuracyM != null).map((r) => r.accuracyM);

  // Each person and service refused at least once: did they get in after all (by GPS, the QR code or by hand)?
  const pairs = new Map();
  for (const r of rows) if (r.workerId && r.sessionId) pairs.set(`${r.workerId}:${r.sessionId}`, { workerId: r.workerId, sessionId: r.sessionId });
  const gotIn = pairs.size
    ? await db.attendance.count({ where: { OR: [...pairs.values()].map((p) => ({ workerId: p.workerId, sessionId: p.sessionId })) } })
    : 0;

  return {
    since,
    total:  rows.length,
    people: new Set(rows.map((r) => r.workerId).filter(Boolean)).size,
    byReason: [...byReason.entries()].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count),
    tooFar: {
      count:           tooFar.length,
      medianBeyondM:   median(beyond),
      medianAccuracyM: median(accuracies),
      poorAccuracy:    accuracies.filter((a) => a > POOR_ACCURACY_M).length,
    },
    refusedThenIn: gotIn,
    refusedPairs:  pairs.size,
  };
}

module.exports = { logRefusal, refusalSummary, POOR_ACCURACY_M };

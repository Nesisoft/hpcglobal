import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Users, UserPlus, CalendarOff, Percent, ChevronRight, MapPinOff } from 'lucide-react';
import AppShell from '../../components/AppShell';
import { Alert, Empty, PageHeader, Spinner, StatCard } from '../../components/ui';
import { PhaseChip } from '../../components/clock';
import { countsLine } from '../../components/register';
import { RateCell, WeeklyTrend } from '../../components/report';
import { api } from '../../lib/api';
import { formatMonth, formatTimeRange } from '../../lib/format';

/** Today at a glance, what is waiting, and how this month is going. */
export default function Dashboard() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    setError('');
    try { setData(await api.get('/admin/dashboard')); } catch (err) { setError(err.message); }
  }, []);
  useEffect(() => {
    load();
    const timer = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 60000);
    return () => clearInterval(timer);
  }, [load]);

  return (
    <AppShell title="Dashboard">
      <PageHeader title="Dashboard" subtitle={data ? `${formatMonth(data.month.from.slice(0, 7))} so far` : 'Today and this month'} />
      <Alert>{error}</Alert>
      {!data ? (
        !error && <div className="py-16 flex justify-center text-purple-brand"><Spinner size={22} /></div>
      ) : (
        <div className="space-y-5">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <StatCard icon={Percent} label="Attendance this month" value={data.month.totals.rate == null ? '—' : `${Math.round(data.month.totals.rate)}%`} color="purple" />
            <StatCard icon={Users} label="Active workers" value={data.workers} color="green" />
            <Link to="/admin/workers?status=PENDING" className="block hover:shadow-md rounded-xl transition-shadow">
              <StatCard icon={UserPlus} label="Sign-ups waiting" value={data.waiting.approvals} color={data.waiting.approvals ? 'gold' : 'purple'} />
            </Link>
            <Link to="/admin/leave" className="block hover:shadow-md rounded-xl transition-shadow">
              <StatCard icon={CalendarOff} label="Leave waiting" value={data.waiting.leave} color={data.waiting.leave ? 'gold' : 'purple'} />
            </Link>
          </div>

          <section>
            <h2 className="section-label mb-2">Today</h2>
            {data.today.length === 0 ? <Empty>No services today.</Empty> : (
              <ul className="card divide-y divide-purple-brand/5">
                {data.today.map((t) => (
                  <li key={t.session.id}>
                    <Link to={`/admin/register/${t.session.id}`} className="px-4 sm:px-5 py-3.5 flex items-center gap-4 hover:bg-purple-brand/[0.03]">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="font-body font-medium text-ink">{t.session.service.name}</p>
                          <PhaseChip phase={t.session.phase} />
                        </div>
                        <p className="text-xs font-body text-ink/50 mt-0.5">
                          {formatTimeRange(t.session.startsAt, t.session.endsAt)} · {countsLine(t.counts)}{t.late ? ` · ${t.late} late` : ''}
                        </p>
                      </div>
                      <ChevronRight size={16} className="text-ink/30 flex-shrink-0" />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {data.problems && <Problems problems={data.problems} />}

          <WeeklyTrend weeks={data.month.weeks} />

          {data.departments.length > 0 && (
            <section className="card p-4 sm:p-5">
              <div className="flex items-center justify-between mb-3">
                <h2 className="section-label">Departments this month</h2>
                <Link to="/admin/reports" className="text-sm font-body text-purple-brand hover:underline">Full report</Link>
              </div>
              <ul className="space-y-2">
                {[...data.departments].sort((a, b) => (b.rate ?? -1) - (a.rate ?? -1)).map((d) => (
                  <li key={d.id} className="flex items-center gap-3">
                    <span className="flex-1 min-w-0 truncate text-sm font-body text-ink">{d.name}</span>
                    <span className="text-xs font-body text-ink/45 whitespace-nowrap">{d.attended} of {d.expected - d.excused}</span>
                    <RateCell rate={d.rate} />
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </AppShell>
  );
}

const REASON = {
  TOO_FAR:              'Too far from the venue',
  NO_LOCATION:          'The venue’s location isn’t set',
  LOCATION_DENIED:      'Location blocked on the phone',
  LOCATION_TIMEOUT:     'The phone took too long to find itself',
  LOCATION_UNAVAILABLE: 'The phone couldn’t find itself',
  LOCATION_INSECURE:    'Opened at the wrong address (not https)',
  LOCATION_UNSUPPORTED: 'A browser without location',
  NOT_OPEN:             'Before clock-in opened',
  CLOSED:               'After it had closed',
  CANCELLED:            'A cancelled service',
  NOT_IN:               'Clocking out without clocking in',
};

/**
 * Clock-ins that didn't happen this past week, and why — with a plain hint
 * on what would help: widening a radius, or the QR code.
 */
function Problems({ problems: p }) {
  if (!p.total) {
    return (
      <section className="card p-4 sm:p-5 flex items-center gap-3">
        <MapPinOff size={18} className="text-green-600 flex-shrink-0" aria-hidden="true" />
        <p className="text-sm font-body text-ink/65">No clock-in problems in the last 7 days.</p>
      </section>
    );
  }
  const far = p.tooFar;
  let hint = null;
  if (far.count >= 3) {
    if (far.poorAccuracy * 2 >= far.count) {
      hint = 'Most of the “too far” phones had only a rough idea where they were — usually indoors. Widening the radius won’t help much: point people to the QR code on the screen at church.';
    } else if (far.medianBeyondM != null && far.medianBeyondM <= 100) {
      hint = `Most of the “too far” phones knew where they were and were just outside the limit — typically ${far.medianBeyondM} m beyond. Consider widening the radius in Services.`;
    } else {
      hint = 'The “too far” phones were well beyond the limit. Check the venue’s location is set right in Services.';
    }
  }
  return (
    <section className="card p-4 sm:p-5">
      <div className="flex items-center justify-between mb-1">
        <h2 className="section-label">Clock-in problems — last 7 days</h2>
        <Link to="/admin/services" className="text-sm font-body text-purple-brand hover:underline">Services</Link>
      </div>
      <p className="text-sm font-body text-ink/65 mb-3">
        {p.total} refused, {p.people} {p.people === 1 ? 'person' : 'people'}
        {p.refusedPairs > 0 && <> · {p.refusedThenIn} of {p.refusedPairs} got in after all (GPS, the QR code or by hand)</>}
      </p>
      <ul className="space-y-1.5 mb-3">
        {p.byReason.map((r) => (
          <li key={r.reason} className="flex items-center gap-3 text-sm font-body">
            <span className="flex-1 min-w-0 text-ink/80">{REASON[r.reason] ?? r.reason}</span>
            <span className="tabular-nums text-ink font-medium">{r.count}</span>
          </li>
        ))}
      </ul>
      {far.count > 0 && (
        <p className="text-xs font-body text-ink/50">
          Too far: typically {far.medianBeyondM ?? '—'} m beyond the limit; phones typically sure to {far.medianAccuracyM ?? '—'} m
          {far.poorAccuracy > 0 && <>; {far.poorAccuracy} with only a rough fix (over 100 m)</>}.
        </p>
      )}
      {hint && <p className="mt-3 rounded-lg bg-gold/10 border border-gold/30 p-3 text-sm font-body text-ink/75">{hint}</p>}
    </section>
  );
}

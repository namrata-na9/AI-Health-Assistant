// Phase 3: doctor summary ("Prep my notes"). Two views of the same summary:
// - On her phone: Medications first (collapsed; our clinician flagged meds as most important), then
//   "3 things I'll highlight" cards, then every other section collapsed to an icon, a title and a
//   one-line summary; tap to see the full section.
// - On paper (print / save as PDF): the full document, every section open, no icons, one US Letter
//   page. Medications come right after the header.
// Written for her doctor: clinical terms allowed, never a diagnosis. Built in lib/doctorSummary.ts
// from real data only; the topics are the ones in her doctor notes. Print rules: .doc in index.css.
import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { Button } from '@coinbase/cds-web/buttons/Button';
import { IconButton } from '@coinbase/cds-web/buttons/IconButton';
import { Icon } from '@coinbase/cds-web/icons/Icon';
import { HStack, VStack } from '@coinbase/cds-web/layout';
import { Text } from '@coinbase/cds-web/typography/Text';
import type { IconName } from '@coinbase/cds-icons';
import { Label } from '../brand/Label';
import { Serif } from '../brand/Serif';
import { careTypes } from '../config/careTeam';
import { summaryCopy, worthDiscussing } from '../config/doctorSummary';
import type { CheckIn, HealthHistory } from '../data/types';
import { buildDoctorSummary, NOT_DISCUSSED, type DoctorSummary, type SummaryTopic } from '../lib/doctorSummary';
import type { TrendCode } from '../lib/trends';
import { shortDate } from '../lib/trends';
import { useDoctorNotes } from '../lib/useDoctorNotes';
import { getHealthHistory } from '../services/health';

const NO_CHECK_INS: CheckIn[] = [];

const topicIcon: Record<TrendCode, IconName> = {
  F1: 'thermometer',
  F2: 'moon',
  F3: 'faces',
  F4: 'lightning',
  F5: 'activity',
  F6: 'drops',
  D1: 'briefcase',
};

const trendIcon: Record<SummaryTopic['trend'], { icon: IconName | null; word: string }> = {
  // Arrows follow how she's doing, not the symptom level: worse points down, better points up.
  Worse: { icon: 'diagonalDownArrow', word: 'Worse' },
  Steady: { icon: 'arrowRight', word: 'Steady' },
  Better: { icon: 'diagonalUpArrow', word: 'Better' },
  'Too few ratings to tell': { icon: null, word: 'Too early to tell' },
};

const cap = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);
const plural = (n: number, one: string, many = `${one}s`) => `${n === 0 ? 'None' : n === 1 ? 'One' : n} ${n === 1 ? one : many}`;

/** Top 3 of her selected topics: highest latest rating, then most often mentioned. */
function highlights(s: DoctorSummary) {
  const freq = (t: SummaryTopic) => Number(/In (\d+)/.exec(t.frequency)?.[1] ?? 0);
  return s.groups
    .flatMap((g) => g.topics)
    .sort((a, b) => (b.latest ?? -1) - (a.latest ?? -1) || freq(b) - freq(a))
    .slice(0, 3);
}

export function PrepNotes({ onBack, onEditTopics }: { onBack: () => void; onEditTopics: () => void }) {
  const [data, setData] = useState<HealthHistory | null>(null);
  useEffect(() => {
    getHealthHistory().then(setData);
  }, []);
  const { notes } = useDoctorNotes(data?.check_ins ?? NO_CHECK_INS);
  const summary = useMemo(() => (data ? buildDoctorSummary(data.profile, data.check_ins, notes) : null), [data, notes]);

  if (!summary) return null;
  return (
    <VStack as="main" gap={3} paddingX={2} paddingTop={2} paddingBottom={6}>
      <VStack gap={2} className="no-print">
        <HStack gap={1.5} alignItems="center">
          <IconButton name="backArrow" accessibilityLabel="Back" variant="secondary" onClick={onBack} />
          <Text as="h1" font="headline">Notes for your appointment</Text>
        </HStack>
        <Serif font="title3">{summaryCopy.intro}</Serif>
      </VStack>

      <PhoneSummary s={summary} />
      <SummaryDoc s={summary} />

      <VStack gap={1} className="no-print">
        <Button variant="primary" block onClick={() => window.print()}>Print or save as PDF</Button>
        <Button variant="secondary" block onClick={onEditTopics}>Edit topics</Button>
      </VStack>
    </VStack>
  );
}

/* ------------------------------ Her phone ------------------------------ */

function PhoneSummary({ s }: { s: DoctorSummary }) {
  const top = highlights(s);
  const topics = s.groups.flatMap((g) => g.topics);
  const h = s.header;
  const sections: { icon: IconName; title: string; line: string; body: ReactNode }[] = [
    {
      icon: 'list',
      title: 'Symptoms',
      line: topics.length ? `${plural(topics.length, 'topic')} with details` : 'No topics selected',
      body: <SymptomsBody s={s} />,
    },
    {
      icon: 'calendar',
      title: 'Menstrual cycle pattern',
      line: s.period.lastGap !== null ? `${s.period.lastGap} days between the last two` : h.periodStatus,
      body: <PeriodBody s={s} />,
    },
    {
      icon: 'speechBubble',
      title: 'In your words',
      line: s.quotes.length ? `${plural(s.quotes.length, 'quote')} from your check-ins` : NOT_DISCUSSED,
      body: <QuotesBody s={s} />,
    },
    {
      icon: 'chartLine',
      title: 'Other factors',
      line: s.sleepAvg !== null ? `Sleep ~${s.sleepAvg} hrs` : NOT_DISCUSSED,
      body: <FactorsBody s={s} />,
    },
    ...(s.care.length
      ? [
          {
            icon: 'peopleGroup' as IconName,
            title: 'Other care and support',
            line: careSummary(s),
            body: <CareBody s={s} />,
          },
        ]
      : []),
    {
      icon: 'profile',
      title: 'About you',
      line: `${h.age.replace(/ \(.*\)/, '')} · ${h.checkInCount} check-ins`,
      body: <HeaderBody s={s} />,
    },
    {
      icon: 'clipboard',
      title: worthDiscussing.title,
      line: `${worthDiscussing.items.length} standard checks`,
      body: <WorthBody />,
    },
    {
      icon: 'sparkle',
      title: 'Your goals',
      line: s.goals.length ? s.goals[0] : NOT_DISCUSSED,
      body: <GoalsBody s={s} />,
    },
  ];

  return (
    <VStack gap={3} className="screen-only">
      <div className="sum-list">
        <Collapsible icon="pillBottle" title="Medications and supplements" line={s.medications.length ? `${s.medications.length} listed` : NOT_DISCUSSED} body={<MedsBody s={s} />} />
      </div>
      {top.length > 0 && (
        <VStack gap={1.5}>
          <Label dot>3 things I'll highlight</Label>
          <VStack gap={1}>
            {top.map((t) => (
              <HighlightCard key={t.code} t={t} />
            ))}
          </VStack>
        </VStack>
      )}

      <VStack gap={1.5}>
        <Label>Everything else in your notes</Label>
        <div className="sum-list">
          {sections.map((x) => (
            <Collapsible key={x.title} {...x} />
          ))}
        </div>
      </VStack>
    </VStack>
  );
}

function IconDisc({ name }: { name: IconName }) {
  return (
    <span className="sum-icon" aria-hidden="true">
      <Icon name={name} size="s" color="fg" />
    </span>
  );
}

function HighlightCard({ t }: { t: SummaryTopic }) {
  const trend = trendIcon[t.trend];
  return (
    <div className="sum-card">
      <IconDisc name={topicIcon[t.code]} />
      <VStack gap={0} style={{ flex: 1, minWidth: 0 }}>
        <Text font="headline">{t.plain}</Text>
        <Text font="label2" color="fgMuted">{t.level ? `${cap(t.level)} lately` : 'Not rated yet'}</Text>
      </VStack>
      <span className="sum-trend" data-trend={t.trend}>
        {trend.icon && <Icon name={trend.icon} size="xs" color="currentColor" />}
        {trend.word}
      </span>
    </div>
  );
}

function Collapsible({ icon, title, line, body }: { icon: IconName; title: string; line: string; body: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="sum-row">
      <button type="button" className="sum-head" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}>
        <IconDisc name={icon} />
        <span className="sum-text">
          <span className="sum-title">{title}</span>
          <span className={line === NOT_DISCUSSED ? 'sum-line doc-missing' : 'sum-line'}>{line}</span>
        </span>
        <Icon name={open ? 'caretUp' : 'caretDown'} size="xs" color="fgMuted" />
      </button>
      {open && (
        <div id={id} className="doc doc-inline">
          {body}
        </div>
      )}
    </div>
  );
}

/* --------------------------- Section bodies (shared) --------------------------- */

const Row = ({ label, value }: { label: string; value: string }) => (
  <div className="doc-row">
    <dt>{label}</dt>
    <dd className={value === NOT_DISCUSSED || value === 'Not shared' ? 'doc-missing' : undefined}>{value}</dd>
  </div>
);

const Missing = ({ text = NOT_DISCUSSED }: { text?: string }) => <p className="doc-missing">{text}</p>;

function HeaderBody({ s }: { s: DoctorSummary }) {
  const h = s.header;
  return (
    <dl className="doc-grid">
      <Row label="Age" value={h.age} />
      <Row label="Covers" value={h.range} />
      <Row label="Check-ins" value={String(h.checkInCount)} />
      <Row label="Periods" value={h.periodStatus} />
      <Row label="Hormonal birth control" value={h.birthControl} />
      <Row label="Relevant surgery" value={h.surgery} />
      <Row label="History" value={h.history} />
      <Row label="Ethnicity" value={h.ethnicity} />
    </dl>
  );
}

function PeriodBody({ s }: { s: DoctorSummary }) {
  return (
    <>
      {s.period.lines.map((l) => (
        <p key={l} className={l === NOT_DISCUSSED ? 'doc-missing' : undefined}>{l}</p>
      ))}
      {s.period.note && <p className="doc-note">{s.period.note}</p>}
    </>
  );
}

function QuotesBody({ s }: { s: DoctorSummary }) {
  if (!s.quotes.length) return <Missing />;
  return (
    <ul className="doc-quotes">
      {s.quotes.map((q) => (
        <li key={q.text}>
          <span className="doc-quote">“{q.text}”</span> <span className="doc-date">{shortDate(q.date)}</span>
        </li>
      ))}
    </ul>
  );
}

function SymptomsBody({ s }: { s: DoctorSummary }) {
  if (!s.groups.length) return <Missing text="No topics selected." />;
  return (
    <>
      {s.groups.map((g) => (
        <div key={g.title} className="doc-group">
          <h4>{g.title}</h4>
          {g.topics.map((t) => (
            <div key={t.code} className="doc-topic">
              <p className="doc-topic-name">
                {t.plain} <span className="doc-clinical">({t.clinical})</span>
              </p>
              <p className="doc-topic-facts">
                Latest: {t.severity} · {t.frequency} · Trend: {t.trend}
              </p>
              {t.specifics.length > 0 && <p className="doc-topic-facts">Mentioned: {t.specifics.join(', ')}</p>}
            </div>
          ))}
        </div>
      ))}
    </>
  );
}

function FactorsBody({ s }: { s: DoctorSummary }) {
  return (
    <dl className="doc-grid">
      {s.factors.map((f) => (
        <Row key={f.label} label={f.label} value={f.value} />
      ))}
    </dl>
  );
}

function MedsBody({ s }: { s: DoctorSummary }) {
  return (
    <>
      {s.medications.length ? (
        <ul className="doc-list">
          {s.medications.map((m) => (
            <li key={m.name}>
              <strong>{m.name}</strong> · {m.detail} · {m.started}
            </li>
          ))}
        </ul>
      ) : (
        <Missing />
      )}
      {s.firstReported.length > 0 && (
        <p className="doc-topic-facts">
          First mentioned in check-ins: {s.firstReported.map((f) => `${f.name}, ${f.date}`).join('; ')}.
        </p>
      )}
    </>
  );
}

/** "Dietitian, gym or trainer and 1 more" */
function careSummary(s: DoctorSummary) {
  const names = s.care.map((c, i) => {
    const label = careTypes.find((t) => t.value === c.type)?.label ?? 'Other';
    return i === 0 ? label : label.toLowerCase();
  });
  const first = names.slice(0, 2).join(', ');
  return names.length > 2 ? `${first} and ${names.length - 2} more` : names.join(' and ');
}

function CareBody({ s }: { s: DoctorSummary }) {
  return (
    <ul className="doc-list">
      {s.care.map((c) => (
        <li key={c.line}>{c.line}</li>
      ))}
    </ul>
  );
}

/* [needs clinician check] whole section: config/doctorSummary.ts */
function WorthBody() {
  return (
    <p>
      {worthDiscussing.intro} {worthDiscussing.items.join(', ')}.
    </p>
  );
}

function GoalsBody({ s }: { s: DoctorSummary }) {
  if (!s.goals.length) return <Missing />;
  return (
    <ul className="doc-list">
      {s.goals.map((g) => (
        <li key={g}>{g}</li>
      ))}
    </ul>
  );
}

/* ------------------------------ On paper ------------------------------ */

/** The full document for her doctor: every section open, no icons. Shown only when printing. */
function SummaryDoc({ s }: { s: DoctorSummary }) {
  return (
    <article className="doc print-only" aria-label="Summary for your doctor">
      <header className="doc-head">
        <h2 className="doc-title">{summaryCopy.title}</h2>
        <p className="doc-sub">
          {s.header.name} · Prepared {s.header.prepared}
        </p>
        <HeaderBody s={s} />
      </header>
      <section>
        <h3>Medications and supplements</h3>
        <MedsBody s={s} />
      </section>
      <section>
        <h3>Menstrual cycle pattern</h3>
        <PeriodBody s={s} />
      </section>
      <section>
        <h3>In her words</h3>
        <QuotesBody s={s} />
      </section>
      <section>
        <h3>Symptoms to discuss</h3>
        <SymptomsBody s={s} />
      </section>
      <section>
        <h3>Other factors (context only)</h3>
        <FactorsBody s={s} />
      </section>
      {s.care.length > 0 && (
        <section>
          <h3>Other care and support</h3>
          {/* One paragraph on paper so the page still fits */}
          <p>{s.care.map((c) => c.line).join(' ')}</p>
        </section>
      )}
      <section>
        <h3>{worthDiscussing.title}</h3>
        <WorthBody />
      </section>
      <section>
        <h3>Her goals for this visit</h3>
        <GoalsBody s={s} />
      </section>
      <footer className="doc-foot">{summaryCopy.footer}</footer>
    </article>
  );
}

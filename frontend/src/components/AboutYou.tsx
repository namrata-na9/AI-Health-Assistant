// "About you" on her Profile, as section cards: Basics, Health history, Medications &
// supplements, Your care team, Goals. Each has one pencil; tapping a row or the pencil opens editing.
// Hierarchy: section heading > item value > meta (small gray). Anything she hasn't shared reads
// "Not shared". Edits are saved on the device (lib/profileEdits.ts) and feed the doctor summary.
// Medications: pharmacy and provider linking aren't built; their sheets say so in one line.
import { useId, useState, type ReactNode } from 'react';
import { Button } from '@coinbase/cds-web/buttons/Button';
import { IconButton } from '@coinbase/cds-web/buttons/IconButton';
import { Switch } from '@coinbase/cds-web/controls/Switch';
import { TextInput } from '@coinbase/cds-web/controls/TextInput';
import { Icon } from '@coinbase/cds-web/icons/Icon';
import { HStack, VStack } from '@coinbase/cds-web/layout';
import { Pressable } from '@coinbase/cds-web/system/Pressable';
import { Text } from '@coinbase/cds-web/typography/Text';
import { ethnicityNote, ethnicityOptions, ethnicityWords, NOT_SHARED, PREFER_NOT } from '../config/profile';
import { careLabel, careMeta, careTypes } from '../config/careTeam';
import type { CareEntry, CareType, Profile } from '../data/types';
import { ageWords } from '../lib/age';
import { editProfile } from '../lib/profileEdits';
import { Sheet } from './Sheet';

type Med = Profile['medications'][number];

const periodWords: Record<Profile['period_status'], string> = {
  regular: 'Regular',
  irregular: 'Irregular',
  stopped: 'Stopped',
  not_sure: 'Not sure',
};

const monthYear = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', { month: 'short', year: 'numeric' });

function birthControlWords(b: Profile['birth_control']) {
  if (b.hormonal === null) return NOT_SHARED;
  return b.hormonal ? `Yes${b.method ? `, ${b.method}` : ''}` : 'No';
}

function surgeryWords(s: Profile['surgery']) {
  if (s.hysterectomy === null && s.ovaries_removed === null && !s.other) return NOT_SHARED;
  const parts = [s.hysterectomy && 'Hysterectomy', s.ovaries_removed && 'Ovaries removed', s.other].filter(Boolean);
  return parts.length ? parts.join('; ') : 'None';
}

const medMeta = (m: Med) => [m.dose, m.started ? `since ${monthYear(m.started)}` : null].filter(Boolean).join(' · ');
const sourceWords = (m: Med) => (m.source === 'pharmacy' ? 'From pharmacy' : 'You added');

// ---- Building blocks ----------------------------------------------------------

/** A section card: heading (+ optional subtitle) and one pencil. */
function Section({ id, title, subtitle, pencilLabel, onPencil, children }: { id: string; title: string; subtitle?: string; pencilLabel: string; onPencil: () => void; children: ReactNode }) {
  return (
    <VStack as="section" aria-labelledby={id} background="bg" borderRadius={600} paddingX={3} paddingTop={2} paddingBottom={2} gap={1}>
      <HStack justifyContent="space-between" alignItems="center" gap={1}>
        <VStack gap={0}>
          <Text as="h3" font="title3" id={id}>{title}</Text>
          {subtitle && <Text font="label2" color="fgMuted">{subtitle}</Text>}
        </VStack>
        <IconButton name="pencil" variant="secondary" compact accessibilityLabel={pencilLabel} onClick={onPencil} />
      </HStack>
      {children}
    </VStack>
  );
}

const Muted = ({ children }: { children: string }) => (
  <Text font="body" color="fgMuted" style={{ fontStyle: 'italic' }}>{children}</Text>
);

/** Chips for a single choice. */
function Chips<T extends string>({ label, options, value, onChange }: { label: string; options: { value: T; label: string }[]; value: T | null; onChange: (v: T) => void }) {
  return (
    <HStack gap={0.5} flexWrap="wrap" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} className="day-chip chip-wide" data-on={value === o.value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </HStack>
  );
}

/** Add to and remove from a list (health history, goals). */
function ListEditor({ label, items, onChange, placeholder, onDone }: { label: string; items: string[]; onChange: (xs: string[]) => void; placeholder: string; onDone: () => void }) {
  const [draft, setDraft] = useState('');
  const add = () => {
    if (!draft.trim()) return;
    onChange([...items, draft.trim()]);
    setDraft('');
  };
  return (
    <VStack gap={1}>
      {items.map((x) => (
        <HStack key={x} gap={1} alignItems="center" justifyContent="space-between">
          <Text font="body">{x}</Text>
          <button type="button" className="icon-link" aria-label={`Remove ${x}`} onClick={() => onChange(items.filter((y) => y !== x))}>
            <Icon name="close" size="xs" color="fgMuted" />
          </button>
        </HStack>
      ))}
      <HStack gap={1} alignItems="flex-end">
        <div style={{ flex: 1 }}>
          <TextInput label={`Add to ${label.toLowerCase()}`} placeholder={placeholder} value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={80} compact />
        </div>
        <Button variant="secondary" compact onClick={add} disabled={!draft.trim()}>Add</Button>
      </HStack>
      <Button variant="primary" compact onClick={onDone}>Done</Button>
    </VStack>
  );
}

// ---- Basics ---------------------------------------------------------------------

type BasicKey = 'age' | 'periods' | 'bc' | 'surgery' | 'ethnicity';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function BirthEditor({ year, month }: { year: number; month: number | null }) {
  const [v, setV] = useState(String(year));
  const [m, setM] = useState<number | null>(month);
  const n = Number(v);
  const now = new Date().getFullYear();
  const ok = Number.isInteger(n) && n >= now - 100 && n <= now - 18;
  return (
    <VStack gap={1}>
      <HStack gap={1} alignItems="flex-end">
        <label className="field" style={{ flex: 1 }}>
          <Text font="label1">Birth month (optional)</Text>
          <select value={m ?? ''} onChange={(e) => setM(e.target.value ? Number(e.target.value) : null)}>
            <option value="">Not shared</option>
            {MONTHS.map((name, i) => (
              <option key={name} value={i + 1}>{name}</option>
            ))}
          </select>
        </label>
        <div style={{ width: 110 }}>
          <TextInput label="Birth year" inputMode="numeric" value={v} onChange={(e) => setV(e.target.value.replace(/\D/g, '').slice(0, 4))} compact />
        </div>
      </HStack>
      <Button variant="secondary" compact disabled={!ok || (n === year && m === month)} onClick={() => editProfile({ birth_year: n, birth_month: m })}>
        Save
      </Button>
    </VStack>
  );
}

function SurgeryEditor({ s }: { s: Profile['surgery'] }) {
  const [other, setOther] = useState(s.other ?? '');
  const set = (patch: Partial<Profile['surgery']>) =>
    editProfile({ surgery: { hysterectomy: s.hysterectomy ?? false, ovaries_removed: s.ovaries_removed ?? false, other: s.other, ...patch } });
  const none = s.hysterectomy === false && s.ovaries_removed === false && !s.other;
  return (
    <VStack gap={1}>
      <HStack gap={0.5} flexWrap="wrap">
        <button type="button" className="day-chip chip-wide" aria-pressed={!!s.hysterectomy} data-on={!!s.hysterectomy} onClick={() => set({ hysterectomy: !s.hysterectomy })}>Hysterectomy</button>
        <button type="button" className="day-chip chip-wide" aria-pressed={!!s.ovaries_removed} data-on={!!s.ovaries_removed} onClick={() => set({ ovaries_removed: !s.ovaries_removed })}>Ovaries removed</button>
        <button
          type="button"
          className="day-chip chip-wide"
          aria-pressed={none}
          data-on={none}
          onClick={() => {
            setOther('');
            set({ hysterectomy: false, ovaries_removed: false, other: null });
          }}
        >
          None
        </button>
      </HStack>
      <HStack gap={1} alignItems="flex-end">
        <div style={{ flex: 1 }}>
          <TextInput label="Other surgery (optional)" value={other} onChange={(e) => setOther(e.target.value)} maxLength={80} compact />
        </div>
        <Button variant="secondary" compact onClick={() => set({ other: other.trim() || null })}>Save</Button>
      </HStack>
    </VStack>
  );
}

function BirthControlEditor({ b }: { b: Profile['birth_control'] }) {
  const [method, setMethod] = useState(b.method ?? '');
  return (
    <VStack gap={1}>
      <Chips
        label="Hormonal birth control"
        options={[
          { value: 'yes', label: 'Yes' },
          { value: 'no', label: 'No' },
        ]}
        value={b.hormonal === null ? null : b.hormonal ? 'yes' : 'no'}
        onChange={(v) => editProfile({ birth_control: { hormonal: v === 'yes', method: v === 'yes' ? b.method : null } })}
      />
      {b.hormonal && (
        <HStack gap={1} alignItems="flex-end">
          <div style={{ flex: 1 }}>
            <TextInput label="Which one (optional)" placeholder="e.g. IUD, the pill" value={method} onChange={(e) => setMethod(e.target.value)} maxLength={60} compact />
          </div>
          <Button variant="secondary" compact onClick={() => editProfile({ birth_control: { hormonal: true, method: method.trim() || null } })}>Save</Button>
        </HStack>
      )}
    </VStack>
  );
}

/** One Basics row: small gray label, value beside it; tap to edit just this item. */
function BasicRow({ label, value, note, editing, onTap, editor }: { label: string; value: string; note?: string; editing: boolean; onTap: () => void; editor: ReactNode }) {
  const missing = value === NOT_SHARED;
  return (
    <VStack gap={1} className="about-item">
      <Pressable onClick={onTap} background="bg" style={{ width: '100%' }} aria-expanded={editing} aria-label={`${label}: ${value}. Edit.`}>
        <div className="basic-row">
          <Text font="label2" color="fgMuted">{label}</Text>
          <Text font="body" color={missing ? 'fgMuted' : 'fg'} style={missing ? { fontStyle: 'italic', textAlign: 'left' } : { textAlign: 'left' }}>{value}</Text>
          {note && <Text font="label2" color="fgMuted" style={{ textAlign: 'left', gridColumn: '1 / -1' }}>{note}</Text>}
        </div>
      </Pressable>
      {editing && <div style={{ paddingBottom: 12 }}>{editor}</div>}
    </VStack>
  );
}

function Basics({ p }: { p: Profile }) {
  const [editing, setEditing] = useState<BasicKey | 'all' | null>(null);
  const isOpen = (k: BasicKey) => editing === 'all' || editing === k;
  const tap = (k: BasicKey) => () => setEditing((e) => (e === k ? null : k));
  return (
    <Section id="about-basics" title="Basics" pencilLabel="Edit basics" onPencil={() => setEditing((e) => (e === 'all' ? null : 'all'))}>
      <BasicRow label="Age" value={ageWords(p)} editing={isOpen('age')} onTap={tap('age')} editor={<BirthEditor year={p.birth_year} month={p.birth_month ?? null} />} />
      <BasicRow
        label="Periods"
        value={periodWords[p.period_status]}
        editing={isOpen('periods')}
        onTap={tap('periods')}
        editor={
          <Chips
            label="Periods"
            options={(Object.keys(periodWords) as Profile['period_status'][]).map((k) => ({ value: k, label: periodWords[k] }))}
            value={p.period_status}
            onChange={(v) => editProfile({ period_status: v })}
          />
        }
      />
      <BasicRow label="Hormonal birth control" value={birthControlWords(p.birth_control)} editing={isOpen('bc')} onTap={tap('bc')} editor={<BirthControlEditor b={p.birth_control} />} />
      <BasicRow label="Relevant surgery" value={surgeryWords(p.surgery)} editing={isOpen('surgery')} onTap={tap('surgery')} editor={<SurgeryEditor s={p.surgery} />} />
      <BasicRow
        label="Ethnicity (optional)"
        value={ethnicityWords(p.ethnicity)}
        note={ethnicityNote}
        editing={isOpen('ethnicity')}
        onTap={tap('ethnicity')}
        editor={
          <Chips
            label="Ethnicity"
            options={[...ethnicityOptions.map((o) => ({ value: o, label: o })), { value: PREFER_NOT, label: 'Prefer not to say' }]}
            value={p.ethnicity ?? null}
            onChange={(v) => editProfile({ ethnicity: v })}
          />
        }
      />
      {editing !== null && (
        <Button variant="primary" compact onClick={() => setEditing(null)}>Done</Button>
      )}
    </Section>
  );
}

// ---- Lists: health history, goals -------------------------------------------------

function ListSection({ id, title, items, onChange, placeholder }: { id: string; title: string; items: string[]; onChange: (xs: string[]) => void; placeholder: string }) {
  const [editing, setEditing] = useState(false);
  return (
    <Section id={id} title={title} pencilLabel={`Edit ${title.toLowerCase()}`} onPencil={() => setEditing((e) => !e)}>
      {editing ? (
        <ListEditor label={title} items={items} onChange={onChange} placeholder={placeholder} onDone={() => setEditing(false)} />
      ) : (
        <Pressable onClick={() => setEditing(true)} background="bg" style={{ width: '100%' }} aria-label={`${title}: ${items.join(', ') || NOT_SHARED}. Edit.`}>
          <VStack gap={0.5} alignItems="flex-start" paddingY={0.5}>
            {items.length ? items.map((x) => <Text key={x} font="body" style={{ textAlign: 'left' }}>{x}</Text>) : <Muted>{NOT_SHARED}</Muted>}
          </VStack>
        </Pressable>
      )}
    </Section>
  );
}

// ---- Medications & supplements -----------------------------------------------------

function AddMedForm({ meds, onAdded }: { meds: Med[]; onAdded: () => void }) {
  const [name, setName] = useState('');
  const [kind, setKind] = useState<Med['kind']>('medication');
  const [dose, setDose] = useState('');
  const [started, setStarted] = useState('');
  return (
    <VStack gap={1.5}>
      <TextInput label="Name" placeholder="e.g. Vitamin D" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} compact />
      <Chips
        label="Kind"
        options={[
          { value: 'medication', label: 'Medication' },
          { value: 'supplement', label: 'Supplement' },
        ]}
        value={kind}
        onChange={setKind}
      />
      <TextInput label="Dose (optional)" placeholder="e.g. 10 mg daily" value={dose} onChange={(e) => setDose(e.target.value)} maxLength={60} compact />
      <label className="field">
        <Text font="label1">Start date (optional)</Text>
        <input type="date" value={started} onChange={(e) => setStarted(e.target.value)} />
      </label>
      <Button
        variant="primary"
        block
        disabled={!name.trim()}
        onClick={() => {
          editProfile({ medications: [...meds, { name: name.trim(), kind, dose: dose.trim() || null, started: started || null, source: 'you' }] });
          onAdded();
        }}
      >
        Add
      </Button>
    </VStack>
  );
}

type MedSheet = { kind: 'options' } | { kind: 'add' } | { kind: 'later'; title: string; line: string } | { kind: 'item'; med: Med } | null;

function Medications({ meds }: { meds: Med[] }) {
  const [sheet, setSheet] = useState<MedSheet>(null);
  const close = () => setSheet(null);
  return (
    <Section id="about-meds" title="Medications & supplements" subtitle="Synced from your pharmacy" pencilLabel="Add or link medications" onPencil={() => setSheet({ kind: 'options' })}>
      {meds.length ? (
        <VStack as="ul" gap={0} style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {meds.map((m) => (
            <li key={m.name} className="about-item">
              <Pressable onClick={() => setSheet({ kind: 'item', med: m })} background="bg" style={{ width: '100%' }} aria-label={[m.name, medMeta(m), sourceWords(m)].filter(Boolean).join('. ')}>
                <VStack gap={0.25} alignItems="stretch" paddingY={1.5} width="100%">
                  <HStack gap={1} alignItems="baseline" justifyContent="space-between">
                    <Text font="headline" style={{ textAlign: 'left' }}>{m.name}</Text>
                    <Text font="legal" color="fgMuted" style={{ whiteSpace: 'nowrap' }}>{sourceWords(m)}</Text>
                  </HStack>
                  {medMeta(m) && <Text font="label2" color="fgMuted" style={{ textAlign: 'left' }}>{medMeta(m)}</Text>}
                </VStack>
              </Pressable>
            </li>
          ))}
        </VStack>
      ) : (
        <Muted>{NOT_SHARED}</Muted>
      )}

      {sheet?.kind === 'options' && (
        <Sheet title="Add medications" onClose={close}>
          <VStack gap={1}>
            <Button variant="primary" block onClick={() => setSheet({ kind: 'add' })}>Add manually</Button>
            <Button variant="secondary" block onClick={() => setSheet({ kind: 'later', title: 'Link a pharmacy', line: 'Pharmacy linking is on its way.' })}>Link a pharmacy</Button>
            <Button variant="secondary" block onClick={() => setSheet({ kind: 'later', title: 'Link your provider', line: 'Linking your provider is on its way.' })}>Link your provider</Button>
          </VStack>
        </Sheet>
      )}
      {sheet?.kind === 'add' && (
        <Sheet title="Add manually" onClose={close} closeLabel="Cancel">
          <AddMedForm meds={meds} onAdded={close} />
        </Sheet>
      )}
      {sheet?.kind === 'later' && (
        <Sheet title={sheet.title} onClose={close}>
          <Text font="body" color="fgMuted">{sheet.line}</Text>
        </Sheet>
      )}
      {sheet?.kind === 'item' && (
        <Sheet title={sheet.med.name} onClose={close}>
          <VStack gap={0.5}>
            {medMeta(sheet.med) && <Text font="body">{medMeta(sheet.med)}</Text>}
            <Text font="label2" color="fgMuted">{`${sheet.med.kind === 'supplement' ? 'Supplement' : 'Medication'} · ${sourceWords(sheet.med)}`}</Text>
          </VStack>
          <Button
            variant="secondary"
            block
            onClick={() => {
              editProfile({ medications: meds.filter((x) => x !== sheet.med) });
              close();
            }}
          >
            Remove from my list
          </Button>
        </Sheet>
      )}
    </Section>
  );
}

// ---- Your care team ------------------------------------------------------------------

function CareForm({ entry, onSave, onRemove }: { entry: CareEntry | null; onSave: (e: CareEntry) => void; onRemove?: () => void }) {
  const [type, setType] = useState<CareType>(entry?.type ?? 'doctor');
  const [name, setName] = useState(entry?.name ?? '');
  const [frequency, setFrequency] = useState(entry?.frequency ?? '');
  const [since, setSince] = useState(entry?.since ?? '');
  const [hidden, setHidden] = useState(entry?.hidden ?? false);
  const hideId = useId();
  return (
    <VStack gap={1.5}>
      <Text font="label2" color="fgMuted">Only the type is needed.</Text>
      <Chips label="Type" options={careTypes.map((c) => ({ value: c.value, label: c.label }))} value={type} onChange={setType} />
      <TextInput label="Name" placeholder="e.g. Primary care" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} compact />
      <TextInput label="How often" placeholder="e.g. 2x a week" value={frequency} onChange={(e) => setFrequency(e.target.value)} maxLength={40} compact />
      <label className="field">
        <Text font="label1">Since</Text>
        <input type="month" value={since} onChange={(e) => setSince(e.target.value)} />
      </label>
      <HStack justifyContent="space-between" alignItems="center" gap={2}>
        <VStack gap={0}>
          <Text font="headline" id={hideId}>Hide from doctor notes</Text>
          <Text font="label2" color="fgMuted">Stays on your profile only.</Text>
        </VStack>
        <span className="switch-std">
          <Switch checked={hidden} onChange={() => setHidden((h) => !h)} aria-labelledby={hideId} />
        </span>
      </HStack>
      <Button
        variant="primary"
        block
        onClick={() =>
          onSave({ id: entry?.id ?? `care_${Date.now()}`, type, name: name.trim() || null, frequency: frequency.trim() || null, since: since || null, hidden })
        }
      >
        {entry ? 'Save' : 'Add'}
      </Button>
      {onRemove && (
        <Button variant="secondary" block onClick={onRemove}>Remove from my care team</Button>
      )}
    </VStack>
  );
}

function CareTeam({ entries, inNotes }: { entries: CareEntry[]; inNotes: boolean }) {
  const [sheet, setSheet] = useState<{ entry: CareEntry | null } | null>(null);
  const close = () => setSheet(null);
  const includeId = useId();
  return (
    <Section id="about-care" title="Your care team" subtitle="Other care and support you get" pencilLabel="Add to your care team" onPencil={() => setSheet({ entry: null })}>
      {entries.length ? (
        <VStack as="ul" gap={0} style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {entries.map((e) => (
            <li key={e.id} className="about-item">
              <Pressable onClick={() => setSheet({ entry: e })} background="bg" style={{ width: '100%' }} aria-label={[e.name ?? careLabel(e), careMeta(e), e.hidden ? 'Hidden from doctor notes' : null, 'Edit'].filter(Boolean).join('. ')}>
                <VStack gap={0.25} alignItems="stretch" paddingY={1.5} width="100%">
                  <HStack gap={1} alignItems="baseline" justifyContent="space-between">
                    <Text font="headline" style={{ textAlign: 'left' }}>{e.name ?? careLabel(e)}</Text>
                    {e.hidden && <Text font="legal" color="fgMuted" style={{ whiteSpace: 'nowrap' }}>Not in notes</Text>}
                  </HStack>
                  {careMeta(e) && <Text font="label2" color="fgMuted" style={{ textAlign: 'left' }}>{careMeta(e)}</Text>}
                </VStack>
              </Pressable>
            </li>
          ))}
        </VStack>
      ) : (
        <Muted>{NOT_SHARED}</Muted>
      )}
      <HStack justifyContent="space-between" alignItems="center" gap={2} paddingTop={1} borderedTop>
        <VStack gap={0}>
          <Text font="headline" id={includeId}>Include in doctor notes</Text>
          <Text font="label2" color="fgMuted">Adds "Other care and support" to your summary.</Text>
        </VStack>
        <span className="switch-std">
          <Switch checked={inNotes} onChange={() => editProfile({ care_in_notes: !inNotes })} aria-labelledby={includeId} />
        </span>
      </HStack>

      {sheet && (
        <Sheet title={sheet.entry ? (sheet.entry.name ?? careLabel(sheet.entry)) : 'Add to your care team'} onClose={close} closeLabel="Cancel">
          <CareForm
            entry={sheet.entry}
            onSave={(next) => {
              editProfile({ care_team: sheet.entry ? entries.map((x) => (x.id === next.id ? next : x)) : [...entries, next] });
              close();
            }}
            onRemove={
              sheet.entry
                ? () => {
                    editProfile({ care_team: entries.filter((x) => x.id !== sheet.entry?.id) });
                    close();
                  }
                : undefined
            }
          />
        </Sheet>
      )}
    </Section>
  );
}

// ---- About you ----------------------------------------------------------------------

export function AboutYou({ profile: p }: { profile: Profile }) {
  return (
    <VStack gap={2} aria-labelledby="about-title" as="section">
      <Text as="h2" font="title2" id="about-title">About you</Text>
      <Basics p={p} />
      <ListSection id="about-history" title="Health history" items={p.health_history} onChange={(xs) => editProfile({ health_history: xs })} placeholder="e.g. Migraines" />
      <Medications meds={p.medications} />
      <CareTeam entries={p.care_team ?? []} inNotes={p.care_in_notes !== false} />
      <ListSection id="about-goals" title="Goals" items={p.goals} onChange={(xs) => editProfile({ goals: xs })} placeholder="e.g. Sleep through the night" />
    </VStack>
  );
}

import {
  type CalendarGroup,
  type Chore,
  type GoogleAccount,
  type Person,
  type Settings,
  type SubscribedCalendar,
  describeRecurrence,
} from '@dashboard/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { type Board, type HomeAssistantStatus, type ImmichAlbum, type ImmichHealth, type VersionInfo, type VoiceStatus, api } from '../../api';
import { displayVersion } from '../../components/UpdateNotice';
import { type DisplayStatus, nativeDisplay } from '../../display';
import { nativeGoogle } from '../../google';
import { Field, Modal, fieldStyle } from '../../components/Modal';
import { MultiPickerField, PickerField } from '../../components/pickers';
import { ScreenScroll } from '../../components/ScreenScroll';
import { Avatar, Button, Icon, Switch, TapButton } from '../../components/ui';
import { EASE, type IconName, col, deep, soft } from '../../theme';
import { useNarrow } from '../../state';
import { ChipRow, ItemRow, Panel, ToggleRow, rowStyle } from './controls';

export type SettingsSection = 'family' | 'calendar' | 'home' | 'chores' | 'points' | 'display' | 'security';

const SECTIONS: Array<{ id: SettingsSection; label: string; sub: string; icon: IconName }> = [
  { id: 'family', label: 'Family', sub: 'Everyone in the house', icon: 'star' },
  { id: 'calendar', label: 'Calendar', sub: 'Google accounts and subscriptions', icon: 'calendar' },
  { id: 'home', label: 'Home', sub: 'Home Assistant and voice', icon: 'home' },
  { id: 'chores', label: 'Chores', sub: 'Boards, streaks, and the chore list', icon: 'check' },
  { id: 'points', label: 'Points', sub: 'Extra jobs and rewards', icon: 'gift' },
  { id: 'display', label: 'Display', sub: 'Theme and frame mode', icon: 'bulb' },
  { id: 'security', label: 'Parent PIN', sub: 'Who can change these settings', icon: 'lock' },
];

interface Props {
  section: SettingsSection;
  onSection: (section: SettingsSection) => void;
  people: Person[];
  settings: Settings;
  board: Board;
  night: boolean;
  say: (text: string, hue?: number) => void;
  onSettingsChange: (settings: Settings) => void;
  onPeopleChange: () => Promise<void>;
  onBoardChange: () => Promise<void>;
  onEditPerson: (person: Person | null) => void;
  onEditChore: (chore: Chore | null) => void;
  onEditExtra: (extra: { id?: string; title: string; points: number } | null) => void;
  onEditReward: (reward: { id?: string; label: string; cost: number } | null) => void;
  onLock: () => void;
}

export function SettingsScreen(props: Props) {
  const { section, onSection, night } = props;
  const narrow = useNarrow();
  // Below the breakpoint this is a drill-down: the list until a section is
  // picked, then that section full-width with a way back. Local rather than
  // lifted, since SettingsScreen unmounts on leaving the tab — so coming
  // back always starts at the list again, regardless of which section was
  // open last.
  const [drilled, setDrilled] = useState(false);
  const showList = !narrow || !drilled;
  const showContent = !narrow || drilled;
  const current = SECTIONS.find((s) => s.id === section);

  return (
    <div className="settings-layout">
      {showList && (
        <ScreenScroll outerClassName="settings-nav" innerClassName="settings-nav-inner page-gutter">
          {SECTIONS.map((s) => {
            // Narrow mode shows this list only before a section is picked
            // (drilling in swaps it for the content pane), so "selected"
            // never means anything here — every row is just a button, with
            // a chevron standing in for the accent highlight wide mode uses.
            const on = !narrow && s.id === section;
            return (
              <TapButton
                key={s.id}
                className="settings-nav-item"
                onClick={() => {
                  onSection(s.id);
                  setDrilled(true);
                }}
                style={{
                  background: on || narrow ? 'var(--card)' : 'transparent',
                  color: on || narrow ? 'var(--ink)' : 'var(--ink2)',
                  boxShadow: on || narrow ? '0 1px 2px rgba(20,24,40,.05),0 14px 28px -20px rgba(20,24,40,.3)' : 'none',
                }}
              >
                <span
                  className="settings-nav-icon"
                  style={{
                    background: on ? soft(258, night) : 'var(--chip)',
                    color: on ? deep(258, night) : 'var(--ink2)',
                  }}
                >
                  <Icon name={s.icon} size={22} />
                </span>
                <span className="settings-nav-copy">
                  <span className="settings-nav-label">{s.label}</span>
                  <span className="settings-nav-subtitle">{s.sub}</span>
                </span>
                {narrow && (
                  <Icon name="chevronRight" size={20} style={{ flex: 'none', marginLeft: 'auto', opacity: 0.4 }} />
                )}
              </TapButton>
            );
          })}
        </ScreenScroll>
      )}

      {showContent && (
        <ScreenScroll outerClassName="settings-content" innerClassName="settings-content-inner page-gutter">
          {narrow && (
            <TapButton
              onClick={() => setDrilled(false)}
              style={{ display: 'flex', alignItems: 'center', gap: 4, alignSelf: 'flex-start', padding: '4px 2px', color: 'var(--ink2)', fontSize: 15, fontWeight: 800 }}
            >
              <Icon name="chevronLeft" size={20} />
              {current?.label ?? 'Settings'}
            </TapButton>
          )}
          {section === 'family' && <FamilySection {...props} />}
          {section === 'calendar' && <CalendarSection {...props} />}
          {section === 'home' && <HomeSection say={props.say} />}
          {section === 'chores' && <ChoresSection {...props} />}
          {section === 'points' && <PointsSection {...props} />}
          {section === 'display' && <DisplaySection {...props} />}
          {section === 'security' && <SecuritySection {...props} />}
        </ScreenScroll>
      )}
    </div>
  );
}

function HomeSection({ say }: Pick<Props, 'say'>) {
  const [status, setStatus] = useState<HomeAssistantStatus>({ configured: false, url: null, state: 'disconnected', lastConnectedAt: null, lastError: null, lastErrorAt: null });
  const [url, setUrl] = useState('');
  const [token, setToken] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(false);

  const load = useCallback(async () => {
    try {
      const next = await api.homeConfig();
      setStatus(next);
      setUrl(next.url ?? '');
    } catch (err) {
      say(err instanceof Error ? err.message : 'Could not load Home Assistant settings', 25);
    } finally {
      setLoading(false);
    }
  }, [say]);

  useEffect(() => { void load(); }, [load]);

  const connect = async () => {
    setSaving(true);
    try {
      const next = await api.saveHomeConfig({ url, token });
      setStatus(next);
      setToken('');
      setEditing(false);
      say('Home Assistant connected', 148);
    } catch (err) {
      say(err instanceof Error ? err.message : 'Could not connect to Home Assistant', 25);
    } finally {
      setSaving(false);
    }
  };

  const disconnect = async () => {
    try {
      await api.clearHomeConfig();
      setStatus({ configured: false, url: null, state: 'disconnected', lastConnectedAt: null, lastError: null, lastErrorAt: null });
      setUrl('');
      setToken('');
      setEditing(false);
      say('Home Assistant disconnected');
    } catch (err) {
      say(err instanceof Error ? err.message : 'Could not disconnect Home Assistant', 25);
    }
  };

  const tone = status.state === 'connected' ? 'Connected' : status.state === 'connecting' ? 'Connecting…' : status.state === 'error' ? 'Connection unavailable' : 'Disconnected';
  return (
    <>
      <Panel title="Home Assistant" sub="Connect Oriel to the Home Assistant server on your network">
        {!loading && (!status.configured || editing) && (
          <>
            <Field label="Home Assistant URL" sub="For example, http://homeassistant.local:8123">
              <input value={url} onChange={(event) => setUrl(event.target.value)} placeholder="http://homeassistant.local:8123" style={fieldStyle} inputMode="url" />
            </Field>
            <Field label="Long-lived access token" sub="Create one at the bottom of your Home Assistant profile page. Oriel encrypts it and never sends it to the dashboard.">
              <input value={token} onChange={(event) => setToken(event.target.value)} placeholder={status.configured ? 'Paste a new token' : 'Paste access token'} style={fieldStyle} type="password" autoComplete="off" />
            </Field>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
              {status.configured && <Button onClick={() => { setEditing(false); setToken(''); setUrl(status.url ?? ''); }}>Cancel</Button>}
              <Button variant="primary" disabled={saving || !url.trim() || !token.trim()} onClick={() => void connect()}>{saving ? 'Connecting…' : 'Connect'}</Button>
            </div>
          </>
        )}
        {!loading && status.configured && !editing && (
          <div style={{ ...rowStyle, flexWrap: 'wrap' }}>
            <span style={{ width: 11, height: 11, borderRadius: '50%', background: status.state === 'connected' ? 'var(--success)' : 'var(--danger)' }} />
            <div style={{ flex: 1, minWidth: 180 }}>
              <div style={{ fontSize: 17, fontWeight: 800 }}>{tone}</div>
              <div style={{ fontSize: 14.5, color: 'var(--ink2)', fontWeight: 600 }}>{status.url}</div>
              {status.state !== 'connected' && status.lastConnectedAt && (
                <div style={{ fontSize: 13, color: 'var(--ink2)', fontWeight: 600 }}>
                  Last connected {new Date(status.lastConnectedAt).toLocaleString()}
                </div>
              )}
              {status.state !== 'connected' && status.lastError && (
                <div style={{ fontSize: 13, color: 'var(--danger)', fontWeight: 600 }}>
                  {status.lastError}{status.lastErrorAt ? ` (${new Date(status.lastErrorAt).toLocaleString()})` : ''}
                </div>
              )}
            </div>
            <Button onClick={() => setEditing(true)}>Change</Button>
            <Button onClick={() => void disconnect()}>Disconnect</Button>
          </div>
        )}
        {loading && <div style={{ color: 'var(--ink2)', fontWeight: 700 }}>Checking Home Assistant…</div>}
      </Panel>
      <VoiceSettings say={say} />
      <Panel title="Dashboard access" sub="Parents choose devices with Edit on the Home tab. Once published, their controls are available to everyone.">
        <div style={{ color: 'var(--ink2)', fontSize: 15, fontWeight: 650, lineHeight: 1.5 }}>
          A device needing attention — a triggered alarm, a low battery — always shows there and on the screen saver. A door, lock, or cover also shows its open or unlocked status on the screen saver automatically.
        </div>
      </Panel>
    </>
  );
}

function VoiceSettings({ say }: Pick<Props, 'say'>) {
  const [status, setStatus] = useState<VoiceStatus | null>(null);
  const [url, setUrl] = useState('');
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(false);

  const load = useCallback(async () => {
    try {
      const next = await api.voiceConfig();
      setStatus(next);
      setUrl(next.url ?? '');
    } catch (err) {
      say(err instanceof Error ? err.message : 'Could not load voice settings', 25);
    }
  }, [say]);

  useEffect(() => { void load(); }, [load]);

  const connect = async () => {
    setSaving(true);
    try {
      setStatus(await api.saveVoiceConfig({ url }));
      setEditing(false);
      say('Voice connected', 148);
    } catch (err) {
      say(err instanceof Error ? err.message : 'Could not connect to the voice engine', 25);
    } finally {
      setSaving(false);
    }
  };

  const disconnect = async () => {
    try {
      await api.clearVoiceConfig();
      setStatus({ url: null, state: 'not-configured', error: null, displays: 0 });
      setUrl('');
      setEditing(false);
      say('Voice turned off');
    } catch (err) {
      say(err instanceof Error ? err.message : 'Could not turn off voice', 25);
    }
  };

  const configured = status !== null && status.state !== 'not-configured';
  const displays = status?.displays === 1 ? '1 display listening' : `${status?.displays ?? 0} displays listening`;
  return (
    <Panel title="Voice" sub="Connect the wall display's wake word to a voice engine on your network">
      {status && (!configured || editing) && (
        <>
          <Field label="Voice engine address" sub="For an engine on the same computer as Oriel's server, ws://host.docker.internal:8899/ws">
            <input value={url} onChange={(event) => setUrl(event.target.value)} placeholder="ws://host.docker.internal:8899/ws" style={fieldStyle} inputMode="url" />
          </Field>
          <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
            {configured && <Button onClick={() => { setEditing(false); setUrl(status.url ?? ''); }}>Cancel</Button>}
            <Button variant="primary" disabled={saving || !url.trim()} onClick={() => void connect()}>{saving ? 'Connecting…' : 'Connect'}</Button>
          </div>
        </>
      )}
      {status && configured && !editing && (
        <div style={{ ...rowStyle, flexWrap: 'wrap' }}>
          <span style={{ width: 11, height: 11, borderRadius: '50%', background: status.state === 'connected' ? 'var(--success)' : 'var(--danger)' }} />
          <div style={{ flex: 1, minWidth: 180 }}>
            <div style={{ fontSize: 17, fontWeight: 800 }}>{status.state === 'connected' ? `Connected · ${displays}` : 'Voice engine unreachable'}</div>
            <div style={{ fontSize: 14.5, color: 'var(--ink2)', fontWeight: 600 }}>{status.url}</div>
            {status.error && <div style={{ fontSize: 13, color: 'var(--danger)', fontWeight: 600 }}>{status.error}</div>}
          </div>
          <Button onClick={() => setEditing(true)}>Change</Button>
          <Button onClick={() => void disconnect()}>Turn off</Button>
        </div>
      )}
      {!status && <div style={{ color: 'var(--ink2)', fontWeight: 700 }}>Checking voice…</div>}
    </Panel>
  );
}

// ---------- family ----------

function FamilySection({ people, night, onEditPerson }: Props) {
  const roleLabel: Record<Person['role'], string> = {
    kid: 'Kid',
    parent: 'Parent',
  };

  return (
    <Panel
      title="Family members"
      sub="Tap anyone to edit their name, photo, color, and birthday"
      addLabel="+ Add someone"
      onAdd={() => onEditPerson(null)}
    >
      {people.map((p) => (
        <ItemRow
          key={p.id}
          label={p.name}
          sub={[roleLabel[p.role], p.bday ? bdayLabel(p.bday) : null].filter(Boolean).join(' · ')}
          leading={<Avatar name={p.name} hue={p.hue} night={night} size={46} avatarUrl={p.avatarUrl} avatarKey={p.avatarKey} ring />}
          onClick={() => onEditPerson(p)}
        />
      ))}
    </Panel>
  );
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function bdayLabel(bday: string): string {
  const m = /^(\d{1,2})-(\d{1,2})$/.exec(bday);
  if (!m) return '';
  return `${MONTHS[Number(m[1]) - 1] ?? ''} ${m[2]}`;
}

// ---------- calendar ----------

/**
 * What an empty panel should say. `absent` — the real "there is nothing here" —
 * is only ever shown once a request has actually come back saying so.
 */
function emptyNote(status: 'loading' | 'ready' | 'error', absent: string): string {
  if (status === 'loading') return 'Checking…';
  if (status === 'error') return 'Could not reach the dashboard service, so this may be out of date.';
  return absent;
}

const isLoopback = (hostname: string) => hostname === 'localhost' || hostname === '127.0.0.1';

/**
 * Google returns the browser to the redirect address, and `localhost` there
 * means the device showing the page. From any other device the sign-in can
 * never get back to Oriel. Returns the address to use instead, or null.
 */
function signInElsewhere(authUrl: string): string | null {
  const redirect = new URL(new URL(authUrl).searchParams.get('redirect_uri') ?? window.location.href);
  return isLoopback(redirect.hostname) && !isLoopback(window.location.hostname) ? redirect.origin : null;
}

function CalendarSection({ settings, people, night, say, onSettingsChange }: Props) {
  const [accounts, setAccounts] = useState<GoogleAccount[]>([]);
  const [calendars, setCalendars] = useState<SubscribedCalendar[]>([]);
  const [configured, setConfigured] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [signInAt, setSignInAt] = useState<string | null>(null);
  /**
   * An empty list is not the same claim as an unanswered one. Until the fetch
   * lands we know nothing, and saying "no account connected" would be inventing
   * an answer — the reading that sends someone to Settings to reconnect an
   * account that was there the whole time.
   */
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');

  const load = useCallback(async () => {
    try {
      const data = await api.calendars();
      setAccounts(data.accounts);
      setCalendars(data.calendars);
      setConfigured(data.configured);
      setStatus('ready');
    } catch {
      setStatus('error');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const connect = async () => {
    try {
      const { url, clientId, scopes } = await api.googleAuthUrl();
      const native = nativeGoogle();
      if (native) {
        const code = (await native.signIn({ clientId, scopes }))?.code;
        if (!code) return;
        const { email } = await api.googleCode(code);
        say(`${email} connected`, 148);
        await load();
        return;
      }
      const elsewhere = signInElsewhere(url);
      setSignInAt(elsewhere);
      if (elsewhere) return;
      // Google's consent screen refuses to render in an iframe, so this has to
      // be a real window. On a kiosk it opens in the same tab and comes back.
      const popup = window.open(url, 'google-auth', 'width=520,height=680');
      if (!popup) {
        window.location.href = url;
        return;
      }
      const timer = window.setInterval(() => {
        if (popup.closed) {
          window.clearInterval(timer);
          void load();
        }
      }, 800);
    } catch (err) {
      say(err instanceof Error ? err.message : 'Could not start Google sign-in', 25);
    }
  };

  const sync = async () => {
    setSyncing(true);
    try {
      const res = await api.syncCalendars();
      say(`Synced ${res.calendars} calendars`, 148);
      await load();
    } catch (err) {
      say(err instanceof Error ? err.message : 'Sync failed', 25);
    } finally {
      setSyncing(false);
    }
  };

  const patchSettings = async (patch: Partial<Settings>) => {
    onSettingsChange({ ...settings, ...patch });
    try {
      onSettingsChange(await api.updateSettings(patch));
    } catch (err) {
      onSettingsChange(settings);
      say(err instanceof Error ? err.message : 'Could not save', 25);
    }
  };

  return (
    <>
      <Panel
        title="Google accounts"
        sub={
          configured
            ? 'Sign in to pull in every calendar on the account'
            : 'Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET on the server, then restart it'
        }
        addLabel={configured ? '+ Add a Google account' : undefined}
        onAdd={status === 'ready' && configured ? () => void connect() : undefined}
      >
        {accounts.map((account) => (
          <div key={account.id} style={rowStyle}>
            <span
              style={{
                flex: 'none',
                width: 12,
                height: 12,
                borderRadius: '50%',
                background: account.error ? col(25, night) : col(148, night),
              }}
            />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 17, fontWeight: 800, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {account.email}
              </div>
              <div style={{ fontSize: 14.5, color: 'var(--ink2)', fontWeight: 600 }}>
                {account.error
                  ? account.error
                  : account.lastSyncAt
                    ? `Signed in · synced ${relative(account.lastSyncAt)}`
                    : 'Signed in'}
              </div>
            </div>
            <Button
              onClick={async () => {
                await api.disconnectAccount(account.id);
                say(`${account.email} disconnected`, 25);
                await load();
              }}
              style={{ flex: 'none' }}
            >
              Disconnect
            </Button>
          </div>
        ))}
        {accounts.length === 0 && (
          <div style={{ padding: '6px 2px', color: 'var(--ink2)', fontWeight: 700 }}>
            {emptyNote(status, 'No Google account connected yet.')}
          </div>
        )}
        {signInAt && (
          <div role="status" style={{ padding: '6px 2px', color: 'var(--ink)', fontWeight: 700 }}>
            Google sign-in can’t finish on this device. On the computer that runs Oriel, open {signInAt} and add the
            account there. It will then show up here too.
          </div>
        )}
        {accounts.length > 0 && (
          <Button onClick={() => void sync()} style={{ alignSelf: 'flex-start' }}>
            <Icon name="sync" size={17} />
            {syncing ? 'Syncing…' : 'Sync now'}
          </Button>
        )}
      </Panel>

      <Panel
        title="Subscribed calendars"
        sub="Assign a calendar to a person, or to Parents, Kids, or All, to give its events their color"
        delay={60}
      >
        {calendars.map((cal) => (
          <div key={cal.id} style={{ ...rowStyle, flexWrap: 'wrap' }}>
            <div style={{ flex: 1, minWidth: 180 }}>
              <div style={{ fontSize: 17, fontWeight: 800 }}>{cal.summary}</div>
              <div style={{ fontSize: 14.5, color: 'var(--ink2)', fontWeight: 600 }}>
                {cal.readOnly ? 'Read only' : 'Read + write'}
                {cal.primary && ' · primary'}
              </div>
            </div>

            <div style={{ flex: '1 1 220px', minWidth: 180 }}>
              <PickerField
                label="Assigned to"
                options={[
                  { id: '', label: 'Unassigned' },
                  ...people.map((p) => ({
                    id: `p:${p.id}`,
                    label: p.name,
                    leading: <Avatar name={p.name} hue={p.hue} night={night} size={30} avatarUrl={p.avatarUrl} avatarKey={p.avatarKey} />,
                  })),
                  { id: 'g:parent', label: 'Parents' },
                  { id: 'g:kid', label: 'Kids' },
                  { id: 'g:all', label: 'All' },
                ]}
                selected={cal.personId ? `p:${cal.personId}` : cal.group ? `g:${cal.group}` : ''}
                placeholder="Unassigned"
                onChange={async (v) => {
                  const patch = v === ''
                    ? { personId: null, group: null }
                    : v.startsWith('p:')
                      ? { personId: v.slice(2), group: null }
                      : { personId: null, group: v.slice(2) as CalendarGroup };
                  const updated = await api.updateCalendar(cal.id, patch);
                  setCalendars((cs) => cs.map((c) => (c.id === cal.id ? updated : c)));
                }}
              />
            </div>

            <Switch
              night={night}
              on={cal.enabled}
              onChange={async (enabled) => {
                setCalendars((cs) => cs.map((c) => (c.id === cal.id ? { ...c, enabled } : c)));
                await api.updateCalendar(cal.id, { enabled });
              }}
            />
          </div>
        ))}
        {calendars.length === 0 && (
          <div style={{ padding: '6px 2px', color: 'var(--ink2)', fontWeight: 700 }}>
            {emptyNote(status, 'Connect an account to see its calendars.')}
          </div>
        )}
      </Panel>

      <Panel title="Display" delay={120}>
        <ChipRow
          label="Week starts on"
          options={['Sunday', 'Monday'] as const}
          value={settings.weekStart}
          onChange={(weekStart) => void patchSettings({ weekStart })}
        />
        <ChipRow
          label="Day view hours"
          options={['6a – 10p', '7a – 9p', 'All 24'] as const}
          value={settings.dayHours}
          onChange={(dayHours) => void patchSettings({ dayHours })}
        />
        <ToggleRow
          night={night}
          label="Show the all-day row"
          on={settings.showAllDay}
          onChange={(showAllDay) => void patchSettings({ showAllDay })}
        />
        <ToggleRow
          night={night}
          label="Show family birthdays"
          sub="An all-day event on everyone's big day"
          on={settings.birthdaysOnCal}
          onChange={(birthdaysOnCal) => void patchSettings({ birthdaysOnCal })}
        />
      </Panel>
    </>
  );
}

function relative(iso: string): string {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

// ---------- chores ----------

function ChoresSection({
  people,
  board,
  settings,
  night,
  say,
  onSettingsChange,
  onPeopleChange,
  onEditChore,
}: Props) {
  const patchSettings = async (patch: Partial<Settings>) => {
    onSettingsChange({ ...settings, ...patch });
    try {
      onSettingsChange(await api.updateSettings(patch));
    } catch (err) {
      onSettingsChange(settings);
      say(err instanceof Error ? err.message : 'Could not save', 25);
    }
  };

  return (
    <>
      <Panel title="Board behavior">
        <ChipRow
          label="Board resets"
          options={['Every night', 'Sunday', 'Monday'] as const}
          value={settings.choreReset}
          onChange={(choreReset) => void patchSettings({ choreReset })}
        />
        <ToggleRow
          night={night}
          label="Celebrate a cleared board"
          sub="Confetti and a cheer when someone finishes"
          on={settings.choreConfetti}
          onChange={(choreConfetti) => void patchSettings({ choreConfetti })}
        />
      </Panel>

      <Panel title="Chore boards" delay={40}>
        <MultiPickerField
          label="Who has a board"
          sub="Parents can be left off entirely. Freeze a streak from their profile on the Chores tab while someone is away."
          options={people.map((p) => ({
            id: p.id,
            label: p.name,
            leading: <Avatar name={p.name} hue={p.hue} night={night} size={30} avatarUrl={p.avatarUrl} avatarKey={p.avatarKey} />,
          }))}
          selected={people.filter((p) => p.onChores).map((p) => p.id)}
          placeholder="Nobody has a board"
          onChange={(ids) => {
            const next = new Set(ids);
            const changed = people.filter((p) => p.onChores !== next.has(p.id));
            void (async () => {
              try {
                await Promise.all(changed.map((p) => api.updatePerson(p.id, { onChores: next.has(p.id) })));
                await onPeopleChange();
              } catch (err) {
                say(err instanceof Error ? err.message : 'Could not save', 25);
              }
            })();
          }}
        />
      </Panel>

      <ChoreListPanel
        people={people}
        night={night}
        say={say}
        onEditChore={onEditChore}
        version={board}
      />

    </>
  );
}

/** A switch under its own caption, for rows that carry more than one. */
/**
 * Every chore, once, with the faces it belongs to.
 *
 * One row per chore rather than one per assignee: a chore shared by three kids
 * is a single thing to edit, and listing it three times invited the reading
 * that each copy could be changed on its own.
 *
 * It reads the full list rather than the board, so a Weekly chore is still
 * editable on the days it isn't due. `version` is whatever the caller changes
 * when a chore is saved or deleted — it's the cue to re-read.
 */
function ChoreListPanel({
  people,
  night,
  say,
  onEditChore,
  version,
}: {
  people: Person[];
  night: boolean;
  say: (text: string, hue?: number) => void;
  onEditChore: (chore: Chore | null) => void;
  version: unknown;
}) {
  const [chores, setChores] = useState<Chore[]>([]);

  useEffect(() => {
    void api
      .allChores()
      .then(setChores)
      .catch((err) => say(err instanceof Error ? err.message : 'Could not load the chores', 25));
  }, [version, say]);

  return (
    <Panel
      title="Chores"
      sub="Tap one to edit its instructions, who it belongs to, or to delete it"
      addLabel="+ New chore"
      onAdd={() => onEditChore(null)}
      delay={80}
    >
      {chores.map((chore) => {
        // A chore can outlive the person it was assigned to, and it still has
        // to be reachable here — otherwise it is invisible and undeletable.
        const assigned = chore.personIds
          .map((id) => people.find((p) => p.id === id))
          .filter((p): p is Person => Boolean(p));
        return (
          <ItemRow
            key={chore.id}
            label={chore.title}
            sub={
              assigned.length === 0
                ? 'Nobody assigned'
                : [assigned.map((p) => p.name).join(', '), chore.description].filter(Boolean).join(' · ')
            }
            leading={<AvatarStack people={assigned} night={night} />}
            tag={describeRecurrence(chore.recurrence)}
            onClick={() => onEditChore(chore)}
          />
        );
      })}

      {chores.length === 0 && (
        <div style={{ padding: '6px 2px', color: 'var(--ink2)', fontWeight: 700 }}>
          No chores yet. Add the first one below.
        </div>
      )}
    </Panel>
  );
}

/** Overlapping faces for whoever a chore belongs to. */
function AvatarStack({ people, night }: { people: Person[]; night: boolean }) {
  const SHOWN = 4;
  const shown = people.slice(0, SHOWN);
  const extra = people.length - shown.length;

  // Nothing to show, but the row still needs its leading column to line up
  // with every other row in the list.
  if (people.length === 0) {
    return (
      <span
        aria-hidden="true"
        style={{
          flex: 'none',
          width: 38,
          height: 38,
          borderRadius: '50%',
          border: '1.5px dashed var(--line)',
        }}
      />
    );
  }

  return (
    <span
      style={{ flex: 'none', display: 'flex', alignItems: 'center' }}
      aria-label={people.map((p) => p.name).join(', ')}
    >
      {shown.map((p, i) => (
        // Each face sits on top of the one before, so the ring reads as an
        // edge rather than the faces blurring into one shape.
        <span
          key={p.id}
          style={{
            marginLeft: i === 0 ? 0 : -11,
            borderRadius: '50%',
            boxShadow: '0 0 0 2.5px var(--card)',
            display: 'flex',
          }}
        >
          <Avatar
            name={p.name}
            hue={p.hue}
            night={night}
            size={38}
            avatarUrl={p.avatarUrl}
            avatarKey={p.avatarKey}
          />
        </span>
      ))}
      {extra > 0 && (
        <span
          style={{
            marginLeft: -11,
            width: 38,
            height: 38,
            borderRadius: '50%',
            display: 'grid',
            placeItems: 'center',
            background: 'var(--chip)',
            color: 'var(--ink2)',
            fontSize: 14,
            fontWeight: 800,
            boxShadow: '0 0 0 2.5px var(--card)',
          }}
        >
          +{extra}
        </span>
      )}
    </span>
  );
}

// ---------- points ----------

/**
 * Everything that moves a balance, in the order points travel: earned on an
 * extra job, spent on a reward, recorded on the ledger.
 *
 * Chores are deliberately not here — they are the baseline expectation and pay
 * nothing, so the only work in this section is work that pays.
 */
function PointsSection({
  board,
  settings,
  night,
  say,
  onSettingsChange,
  onEditExtra,
  onEditReward,
}: Props) {
  const patchSettings = async (patch: Partial<Settings>) => {
    onSettingsChange({ ...settings, ...patch });
    try {
      onSettingsChange(await api.updateSettings(patch));
    } catch (err) {
      onSettingsChange(settings);
      say(err instanceof Error ? err.message : 'Could not save', 25);
    }
  };

  return (
    <>
      <Panel
        title="Extra jobs"
        sub="The only work that earns — kids pick these up for points"
        addLabel="+ New extra job"
        onAdd={() => onEditExtra(null)}
        headerAction={
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flex: 'none' }}>
            <div style={{ textAlign: 'right' }}>
              <div style={{ fontSize: 14.5, fontWeight: 800 }}>Claimable</div>
              <div style={{ fontSize: 12.5, color: 'var(--ink2)', fontWeight: 600 }}>Shows in kids&rsquo; lists</div>
            </div>
            <Switch
              night={night}
              on={settings.claimExtras}
              label="Kids can claim extra jobs"
              onChange={(claimExtras) => void patchSettings({ claimExtras })}
            />
          </div>
        }
      >
        {board.extras.map((extra) => (
          <ItemRow
            key={extra.id}
            label={extra.title}
            tag={`+${extra.points}`}
            tagStyle={{ background: soft(68, night), color: deep(68, night) }}
            onClick={() => onEditExtra(extra)}
          />
        ))}
        {board.extras.length === 0 && (
          <div style={{ padding: '6px 2px', color: 'var(--ink2)', fontWeight: 700 }}>
            No extra jobs yet. Add the first one below.
          </div>
        )}
      </Panel>

      <Panel
        title="Rewards"
        sub="Goals kids can save toward"
        addLabel="+ New reward"
        onAdd={() => onEditReward(null)}
        delay={40}
      >
        {board.rewards.map((reward) => (
          <ItemRow
            key={reward.id}
            label={reward.label}
            tag={`${reward.cost} pts`}
            tagStyle={{ background: soft(305, night), color: deep(305, night) }}
            onClick={() => onEditReward(reward)}
          />
        ))}
        {board.rewards.length === 0 && (
          <div style={{ padding: '6px 2px', color: 'var(--ink2)', fontWeight: 700 }}>
            No rewards yet. Add the first one below.
          </div>
        )}
      </Panel>

      <Panel title="Streak bonus" sub="A little extra for keeping a streak alive" delay={80}>
        <ToggleRow
          label="Award a streak bonus"
          sub="Paid automatically once per milestone — never taken back if the streak later breaks"
          on={settings.streakBonusEnabled}
          night={night}
          onChange={(streakBonusEnabled) => void patchSettings({ streakBonusEnabled })}
        />
        {settings.streakBonusEnabled && (
          <>
            <Field label="Bonus points">
              <input
                type="number"
                min={1}
                max={500}
                value={settings.streakBonusPoints}
                onChange={(e) => {
                  const streakBonusPoints = Number(e.target.value);
                  if (Number.isFinite(streakBonusPoints)) void patchSettings({ streakBonusPoints });
                }}
                style={fieldStyle}
              />
            </Field>
            <ChipRow
              label="Every"
              options={[3, 5, 7, 14, 30] as const}
              value={settings.streakBonusDays as 3 | 5 | 7 | 14 | 30}
              onChange={(streakBonusDays) => void patchSettings({ streakBonusDays })}
            />
          </>
        )}
      </Panel>
    </>
  );
}

// ---------- display ----------

/** What this panel is running, and whether a newer release is waiting. */
function AboutPanel({ say }: { say: (text: string, hue?: number) => void }) {
  const [info, setInfo] = useState<VersionInfo | null>(null);
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    void api.version().then(setInfo).catch(() => undefined);
  }, []);

  const updater = info?.updater;
  const installing = updater?.state === 'requested' || updater?.state === 'running';

  /**
   * While an update runs, keep asking. The server is rebuilt out from under us
   * partway through, so failed requests are expected and ignored — the version
   * that answers afterwards is the answer.
   */
  useEffect(() => {
    if (!installing) return undefined;
    const timer = window.setInterval(() => {
      void api
        .version()
        .then(setInfo)
        .catch(() => undefined);
    }, 3_000);
    return () => window.clearInterval(timer);
  }, [installing]);

  if (!info) return null;
  const behind = info.available && info.available !== info.current;

  const detail = () => {
    if (installing) return updater?.message ?? 'Updating…';
    if (updater?.state === 'failed') return `Update failed: ${updater.message ?? 'unknown error'}`;
    if (info.error) return `Last check failed: ${info.error}`;
    if (behind) {
      return updater?.available
        ? `${info.available} is available`
        : `${info.available} is available — update from the machine running it`;
    }
    if (updater?.state === 'ok' && updater.tag === info.current) return `Updated to ${info.current}`;
    return info.checkedAt ? 'Up to date' : 'Checking for updates…';
  };

  return (
    <Panel title="This dashboard" sub="Version and updates" delay={60}>
      <div style={rowStyle}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div title={info.current} style={{ fontSize: 17, fontWeight: 800 }}>
            {/^v\d/.test(info.current) ? `Version ${info.current}` : displayVersion(info.current)}
          </div>
          <div style={{ fontSize: 14.5, color: 'var(--ink2)', fontWeight: 600 }}>{detail()}</div>
        </div>
        {behind && updater?.available && (
          <Button
            variant="primary"
            disabled={installing}
            onClick={async () => {
              if (!info.available) return;
              try {
                setInfo({ ...info, updater: await api.installUpdate(info.available) });
                say(`Installing ${info.available}`, 258);
              } catch (err) {
                say(err instanceof Error ? err.message : 'Could not start the update', 25);
              }
            }}
            style={{ flex: 'none' }}
          >
            {installing ? 'Updating…' : `Update to ${info.available}`}
          </Button>
        )}
        <Button
          disabled={installing}
          onClick={async () => {
            setChecking(true);
            try {
              setInfo(await api.checkVersion());
              say('Checked for updates', 148);
            } catch (err) {
              say(err instanceof Error ? err.message : 'Check failed', 25);
            } finally {
              setChecking(false);
            }
          }}
          style={{ flex: 'none' }}
        >
          {checking ? 'Checking…' : 'Check now'}
        </Button>
      </div>

      {behind && info.releaseUrl && (
        <a
          href={info.releaseUrl}
          target="_blank"
          rel="noreferrer"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '12px 16px',
            borderRadius: 16,
            border: '1px solid var(--line)',
            fontSize: 15.5,
            fontWeight: 800,
            color: 'var(--ink2)',
            textDecoration: 'none',
          }}
        >
          <Icon name="list" size={17} /> Release notes for {info.available}
        </a>
      )}
    </Panel>
  );
}

function DisplaySection({ settings, say, onSettingsChange }: Props) {
  const patchSettings = async (patch: Partial<Settings>) => {
    onSettingsChange({ ...settings, ...patch });
    try {
      onSettingsChange(await api.updateSettings(patch));
    } catch (err) {
      onSettingsChange(settings);
      say(err instanceof Error ? err.message : 'Could not save', 25);
    }
  };

  return (
    <>
      <Panel title="Screen">
      <ChipRow
        label="Theme"
        options={['Auto', 'Day', 'Night'] as const}
        value={settings.theme}
        onChange={(theme) => void patchSettings({ theme })}
      />
      <ChipRow
        label="Interface size"
        options={['Compact', 'Standard', 'Large'] as const}
        value={settings.interfaceSize}
        onChange={(interfaceSize) => void patchSettings({ interfaceSize })}
      />
      <ChipRow
        label="Frame mode after"
        options={[1, 5, 15, 30] as const}
        value={settings.idleMin as 1 | 5 | 15 | 30}
        onChange={(idleMin) => void patchSettings({ idleMin })}
      />
      </Panel>
      <NightPanel settings={settings} patchSettings={patchSettings} />
      <ImmichPhotos settings={settings} say={say} onSettingsChange={onSettingsChange} />
      <AboutPanel say={say} />
    </>
  );
}

const CLOCK_TIME = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

function NightPanel({ settings, patchSettings }: { settings: Settings; patchSettings: (patch: Partial<Settings>) => Promise<void> }) {
  const [status, setStatus] = useState<DisplayStatus | null>(null);
  const plugin = nativeDisplay();

  useEffect(() => {
    if (!plugin) return;
    void plugin.getStatus().then(setStatus).catch(() => undefined);
  }, [plugin, settings.screenSleep]);

  const time = (label: string, key: 'screenSleepAt' | 'screenWakeAt') => (
    <div style={rowStyle}>
      <div style={{ flex: 1, minWidth: 0, fontSize: 17, fontWeight: 800 }}>{label}</div>
      <input
        type="time"
        aria-label={label}
        value={settings[key]}
        onChange={(e) => {
          if (CLOCK_TIME.test(e.target.value)) void patchSettings({ [key]: e.target.value });
        }}
        style={{ ...fieldStyle, width: 'auto', minWidth: 150 }}
      />
    </div>
  );

  return (
    <Panel title="Night" sub="Turn the wall display's screen off overnight. A touch or the wake word turns it back on." delay={40}>
      <ToggleRow
        label="Screen off at night"
        on={settings.screenSleep}
        onChange={(screenSleep) => void patchSettings({ screenSleep })}
      />
      {settings.screenSleep && time('Turn off at', 'screenSleepAt')}
      {settings.screenSleep && time('Turn on at', 'screenWakeAt')}
      {settings.screenSleep && plugin && status && !status.adminActive && (
        <div style={rowStyle}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 17, fontWeight: 800 }}>Allow this display to turn its screen off</div>
            <div style={{ fontSize: 14.5, color: 'var(--ink2)', fontWeight: 600 }}>
              Until then it goes dark after the system screen timeout instead
            </div>
          </div>
          <Button onClick={() => void plugin.requestAdmin().then(setStatus).catch(() => undefined)}>Allow</Button>
        </div>
      )}
    </Panel>
  );
}

function ImmichPhotos({ settings, say, onSettingsChange }: Pick<Props, 'settings' | 'say' | 'onSettingsChange'>) {
  const [configured, setConfigured] = useState(false);
  const [url, setUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [albums, setAlbums] = useState<ImmichAlbum[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editingConnection, setEditingConnection] = useState(false);
  const [pickingAlbum, setPickingAlbum] = useState(false);
  const [health, setHealth] = useState<ImmichHealth>('disconnected');
  const latestSettings = useRef(settings);
  const settingsWrite = useRef<Promise<void>>(Promise.resolve());
  latestSettings.current = settings;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const status = await api.immichStatus();
      setConfigured(status.configured);
      setUrl(status.url ?? '');
      if (status.configured) {
        const [available, check] = await Promise.all([api.immichAlbums(), api.immichHealth()]);
        setAlbums(available);
        setHealth(check.state);
      } else {
        setAlbums([]);
        setHealth('disconnected');
      }
    } catch (err) {
      say(err instanceof Error ? err.message : 'Could not load Immich', 25);
    } finally {
      setLoading(false);
    }
  }, [say]);

  useEffect(() => { void load(); }, [load]);

  const connect = async () => {
    setSaving(true);
    try {
      await api.saveImmich({ url, apiKey });
      setApiKey('');
      setEditingConnection(false);
      say('Immich connected', 148);
      await load();
    } catch (err) {
      say(err instanceof Error ? err.message : 'Could not connect Immich', 25);
    } finally {
      setSaving(false);
    }
  };

  const savePhotoSettings = (patch: Partial<Settings>, message: string) => {
    const optimistic = { ...latestSettings.current, ...patch };
    latestSettings.current = optimistic;
    onSettingsChange(optimistic);
    settingsWrite.current = settingsWrite.current.catch(() => undefined).then(async () => {
      try {
        const saved = await api.updateSettings(patch);
        latestSettings.current = saved;
        onSettingsChange(saved);
        if (patch.photoAlbumId !== undefined) setHealth((await api.immichHealth()).state);
      } catch (err) {
        say(err instanceof Error ? err.message : message, 25);
        const restored = await api.settings().catch(() => null);
        if (restored) {
          latestSettings.current = restored;
          onSettingsChange(restored);
        }
      }
    });
  };

  const choose = (albumId: string) => {
    const patch: Partial<Settings> = albumId ? { photoProvider: 'immich', photoAlbumId: albumId } : { photoProvider: 'none', photoAlbumId: null };
    savePhotoSettings(patch, 'Could not save album');
  };

  const patchPhotoSettings = (patch: Partial<Settings>) => savePhotoSettings(patch, 'Could not save frame photos');

  const disconnect = async () => {
    try {
      await api.clearImmich();
      onSettingsChange({ ...settings, photoProvider: 'none', photoAlbumId: null });
      setConfigured(false);
      setAlbums([]);
      setHealth('disconnected');
      say('Immich disconnected');
    } catch (err) {
      say(err instanceof Error ? err.message : 'Could not disconnect Immich', 25);
    }
  };

  return (
    <Panel title="Frame photos" sub="Show a rotating Immich album behind the clock when the panel is idle">
      {(!configured || editingConnection) && !loading && (
        <>
          <Field label="Immich server URL" sub="For example, http://immich.local:2283">
            <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="http://immich.local:2283" style={fieldStyle} inputMode="url" />
          </Field>
          <Field label="API key" sub="Create a key with album read and asset view access in Immich">
            <input value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder="Paste API key" style={fieldStyle} type="password" autoComplete="off" />
          </Field>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <Button variant="primary" onClick={() => void connect()} disabled={saving || !url.trim() || !apiKey.trim()}>
            {saving ? 'Connecting…' : 'Connect Immich'}
          </Button>
          {configured && <Button variant="quiet" onClick={() => { setEditingConnection(false); setApiKey(''); }}>Cancel</Button>}
          </div>
        </>
      )}
      {configured && !editingConnection && (
        <>
          <ItemRow
            label="Immich server"
            sub={url}
            tag="Connected"
            onClick={() => setEditingConnection(true)}
          />
          <ItemRow
            label="Photo album"
            sub={settings.photoProvider === 'immich'
              ? albums.find((album) => album.id === settings.photoAlbumId)?.name ?? 'Selected album'
              : 'Clock only'}
            tag={settings.photoProvider === 'immich' ? 'Change' : 'Choose'}
            onClick={() => setPickingAlbum(true)}
          />
          <ChipRow
            label="Photo duration"
            options={[10, 20, 30, 60] as const}
            value={settings.photoDuration}
            onChange={(photoDuration) => void patchPhotoSettings({ photoDuration })}
          />
          {health === 'needs-asset-view' && (
            <div style={{ fontSize: 15, color: 'var(--danger)', fontWeight: 750 }}>This API key can list albums but cannot display photos. Replace it with one that includes Asset View access.</div>
          )}
          {health === 'error' && (
            <div style={{ fontSize: 15, color: 'var(--danger)', fontWeight: 750 }}>Oriel could not load a photo from Immich. Check the server and API key.</div>
          )}
          <ChipRow
            label="Transition"
            options={['fade', 'slide', 'zoom', 'none'] as const}
            value={settings.photoTransition}
            onChange={(photoTransition) => void patchPhotoSettings({ photoTransition })}
          />
          <ChipRow
            label="Photo order"
            options={['shuffle', 'album'] as const}
            value={settings.photoOrder}
            onChange={(photoOrder) => void patchPhotoSettings({ photoOrder })}
          />
          <ChipRow
            label="Framing"
            options={['fill', 'fit'] as const}
            value={settings.photoFit}
            onChange={(photoFit) => void patchPhotoSettings({ photoFit })}
          />
          <ChipRow
            label="Clock readability"
            options={['low', 'medium', 'high'] as const}
            value={settings.photoDim}
            onChange={(photoDim) => void patchPhotoSettings({ photoDim })}
          />
          {albums.length === 0 && <div style={{ fontSize: 15, color: 'var(--ink2)', fontWeight: 650 }}>No albums found. Check the key’s album access.</div>}
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <Button onClick={() => void load()} disabled={loading}>{loading ? 'Refreshing…' : 'Refresh albums'}</Button>
            <Button variant="quiet" onClick={() => void disconnect()}>Disconnect</Button>
          </div>
        </>
      )}
      {loading && !configured && <div style={{ fontSize: 15, color: 'var(--ink2)', fontWeight: 650 }}>Checking Immich…</div>}
      {pickingAlbum && (
        <Modal
          title="Choose frame album"
          sub="Only still photos from this album appear in frame mode"
          onClose={() => setPickingAlbum(false)}
        >
          <ItemRow
            label="Clock only"
            sub="Keep frame mode black behind the clock"
            tag={settings.photoProvider === 'immich' ? undefined : 'Selected'}
            onClick={() => { choose(''); setPickingAlbum(false); }}
          />
          {albums.map((album) => (
            <ItemRow
              key={album.id}
              label={album.name}
              sub={`${album.assetCount} photos`}
              tag={settings.photoProvider === 'immich' && settings.photoAlbumId === album.id ? 'Selected' : undefined}
              onClick={() => { choose(album.id); setPickingAlbum(false); }}
            />
          ))}
        </Modal>
      )}
    </Panel>
  );
}

// ---------- security ----------

function SecuritySection({ settings, say, onSettingsChange, onLock }: Props) {
  const [pin, setPin] = useState('');
  const [confirm, setConfirm] = useState('');

  const save = async () => {
    if (pin !== confirm) {
      say('Those PINs do not match', 25);
      return;
    }
    try {
      await api.setPin(pin);
      onSettingsChange({ ...settings, pinSet: true });
      setPin('');
      setConfirm('');
      say('Parent PIN saved', 148);
    } catch (err) {
      say(err instanceof Error ? err.message : 'Could not save the PIN', 25);
    }
  };

  return (
    <>
      <Panel
        title={settings.pinSet ? 'Change the parent PIN' : 'Set a parent PIN'}
        sub="Kids can always check chores off. The PIN covers everything in Settings: people, calendars, points, and rewards."
      >
        <input
          type="password"
          inputMode="numeric"
          placeholder="New PIN (4–8 digits)"
          value={pin}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 8))}
          style={inputStyle}
        />
        <input
          type="password"
          inputMode="numeric"
          placeholder="Confirm PIN"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value.replace(/\D/g, '').slice(0, 8))}
          style={inputStyle}
        />
        <Button
          variant="primary"
          size="lg"
          onClick={() => void save()}
          disabled={pin.length < 4}
          style={{ alignSelf: 'flex-start' }}
        >
          Save PIN
        </Button>
      </Panel>

      {settings.pinSet && (
        <Panel title="This screen" sub="Lock Settings again when you walk away" delay={60}>
          <Button onClick={onLock} style={{ alignSelf: 'flex-start' }}>
            <Icon name="lock" size={17} /> Lock now
          </Button>
          <Button
            danger
            onClick={async () => {
              await api.clearPin();
              onSettingsChange({ ...settings, pinSet: false });
              say('Parent PIN removed', 25);
            }}
            style={{ alignSelf: 'flex-start' }}
          >
            Remove the PIN
          </Button>
        </Panel>
      )}
      <Panel title="Backup" sub="Download a consistent copy of household data" delay={90}>
        <Button onClick={() => { window.location.href = '/api/backup'; }} style={{ alignSelf: 'flex-start' }}>
          Download SQLite backup
        </Button>
      </Panel>
    </>
  );
}


const inputStyle: React.CSSProperties = {
  width: '100%',
  maxWidth: 320,
  minHeight: 56,
  padding: '14px 18px',
  borderRadius: 16,
  border: '1px solid var(--line)',
  background: 'transparent',
  color: 'var(--ink)',
  fontSize: 19,
  fontWeight: 800,
  letterSpacing: 4,
  outline: 'none',
};

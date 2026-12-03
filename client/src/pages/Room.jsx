import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { AudioLines, ChevronUp, Disc3, GripVertical, Headphones, History, Link2, ListMusic, LogOut, MessageCircle, Pause, Play, Plus, Settings, SkipForward, UsersRound, Volume2, X } from 'lucide-react';
import { DndContext, PointerSensor, KeyboardSensor, closestCenter, useSensor, useSensors } from '@dnd-kit/core';
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { AnimatePresence, motion } from 'framer-motion';
import toast from 'react-hot-toast';
import { api, useSession } from '../api.js';
import { Artwork, Avatar, Modal, Status, cx, dateTime, duration, useRequest } from '../ui.jsx';
import { useRoom } from '../sync/useRoom.js';
import { usePlayer } from '../sync/player.js';
import { Library } from './Library.jsx';
import { Upload } from './Admin.jsx';

const emojis = ['🔥', '💚', '🎧', '✨', '🙌', '💜'];
const suppress = (promise) => void promise.catch(() => {});
const idOf = (item) => String(item?._id ?? item ?? '');
const same = (a, b) => idOf(a) === idOf(b);

function GuestJoin({ code }) {
  const location = useLocation();
  const save = useSession((state) => state.save);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function join(event) {
    event.preventDefault();
    setBusy(true);
    try { save(await api.post('/rooms/' + code + '/guest', { name: new FormData(event.currentTarget).get('name') })); }
    catch (error) { setError(error.message); setBusy(false); }
  }
  return <div className="auth-wrap"><section className="auth-card"><span className="section-icon"><Headphones /></span><h1>Join the room</h1><p>Room code {code}</p>
    <form className="form" onSubmit={join}><label>Display name<input name="name" minLength="2" maxLength="60" required autoComplete="nickname" /></label>
      {error && <p role="alert" className="error">{error}</p>}
      <button className="button primary" disabled={busy}>{busy ? 'Joining…' : 'Join as guest'}</button></form>
    <p><Link to="/login" state={{ next: location.pathname + location.search }}>Sign in</Link> to keep your listening history.</p>
  </section></div>;
}

export function RoomRoute() {
  const { code: rawCode } = useParams();
  const code = rawCode.toUpperCase();
  const location = useLocation();
  const { token, user, checking } = useSession();
  if (!/^[A-Z0-9]{8}$/.test(code)) return <Status error="Enter a valid eight-character room code." />;
  if (checking) return <Status loading text="Checking your session…" />;
  if (!user) {
    if (new URLSearchParams(location.search).has('invite')) return <GuestJoin code={code} />;
    return <div className="auth-wrap"><section className="auth-card"><h1>Join a listening room</h1><p>Sign in to open this room.</p><Link className="button primary" to="/login" state={{ next: location.pathname }}>Sign in</Link></section></div>;
  }
  return <Room key={code} code={code} token={token} user={user} />;
}

function QueueItem({ item, controller, user, vote, remove }) {
  const { setNodeRef, attributes, listeners, transform, transition, isDragging } = useSortable({ id: item._id, disabled: !controller });
  const voted = item.votes.some((id) => same(user, id));
  return <li className={cx('queue-item', isDragging && 'dragging')} ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }}>
    {controller && <button className="icon-btn drag-handle" aria-label={'Move ' + (item.trackId?.title || 'track')} {...attributes} {...listeners}><GripVertical size={17} /></button>}
    <Artwork url={item.trackId?.coverUrl} name={item.trackId?.title} />
    <div className="queue-title"><strong>{item.trackId?.title || 'Unavailable track'}</strong><small>{item.trackId?.artist}{item.addedBy ? ' · Added by ' + item.addedBy.name : ''}</small></div>
    <button className={cx('icon-btn vote', voted && 'voted')} aria-pressed={voted} aria-label={'Upvote ' + (item.trackId?.title || 'track')} onClick={() => vote(item)}><ChevronUp size={15} />{item.votes.length}</button>
    {(controller || same(item.addedBy, user)) && <button aria-label="Remove from queue" className="icon-btn" onClick={() => remove(item)}><X size={17} /></button>}
  </li>;
}

function Queue({ room, user, controller, send, browse }) {
  const [optimistic, setOptimistic] = useState(null);
  const items = optimistic?.version === room.queueVersion ? optimistic.items : room.queue;
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  async function apply(event, payload, next) {
    if (optimistic?.version === room.queueVersion) return;
    setOptimistic({ items: next, version: room.queueVersion });
    try { await send(event, payload); } catch { /* Authoritative snapshot remains visible. */ }
    finally { setOptimistic(null); }
  }
  function vote(item) {
    const hasVote = item.votes.some((id) => same(id, user));
    const next = items.map((entry) => entry._id !== item._id ? entry : { ...entry, votes: hasVote ? entry.votes.filter((id) => !same(id, user)) : [...entry.votes, user._id] });
    if (!room.manualOrder) next.sort((a, b) => b.votes.length - a.votes.length || Date.parse(a.addedAt) - Date.parse(b.addedAt) || a._id.localeCompare(b._id));
    void apply('queue:vote', { itemId: item._id }, next);
  }
  function reorder({ active, over }) {
    if (!over || active.id === over.id) return;
    const next = arrayMove(items, items.findIndex((item) => item._id === active.id), items.findIndex((item) => item._id === over.id));
    void apply('queue:reorder', { ids: next.map((item) => item._id), version: room.queueVersion }, next);
  }
  return <div className="room-panel">
    <div className="panel-heading"><div><h3>Up next</h3><p>{items.length} {items.length === 1 ? 'track' : 'tracks'} · {room.manualOrder ? 'DJ order' : 'Ordered by votes'}</p></div><button onClick={browse} className="icon-btn" aria-label="Browse tracks"><Plus size={21} /></button></div>
    {items.length ? <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={reorder}><SortableContext items={items.map((item) => item._id)} strategy={verticalListSortingStrategy}>
      <ul className="queue-list">{items.map((item) => <QueueItem key={item._id} item={item} controller={controller} user={user} vote={vote} remove={() => void apply('queue:remove', { itemId: item._id }, items.filter((entry) => entry._id !== item._id))} />)}</ul>
    </SortableContext></DndContext> : <div className="quiet"><ListMusic /><strong>The queue is empty</strong><button className="button secondary" onClick={browse}>Add a song</button></div>}
  </div>;
}

function Members({ room, member, send }) {
  return <div className="room-panel"><div className="panel-heading"><div><h3>Listeners</h3><p>{room.members.filter((item) => item.online).length} online</p></div></div>
    <ul className="member-list">{room.members.map((item) => <li key={item.userId._id}>
      <Avatar user={item.userId} /><div><strong>{item.userId.name} {same(item.userId, member.userId) && '(you)'}</strong><small>{item.online ? 'Online' : 'Offline'}{item.muted ? ' · Muted' : ''}</small></div>
      {item.role !== 'LISTENER' && <span className={cx('role', item.role.toLowerCase())}>{item.role}</span>}
      {member.role === 'HOST' && item.role !== 'HOST' && <select aria-label={'Manage ' + item.userId.name} value="" onChange={(event) => suppress(send('member:manage', { userId: item.userId._id, action: event.target.value }))}>
        <option value="" disabled>Manage</option><option value={item.role === 'DJ' ? 'LISTENER' : 'DJ'}>{item.role === 'DJ' ? 'Remove DJ' : 'Make DJ'}</option>
        <option value={item.muted ? 'UNMUTE' : 'MUTE'}>{item.muted ? 'Unmute' : 'Mute'}</option><option value="TRANSFER">Transfer host</option><option value="KICK">Kick</option><option value="BAN">Ban</option>
      </select>}
    </li>)}</ul>
  </div>;
}

function Chat({ messages, typers, member, send }) {
  const [text, setText] = useState('');
  const tail = useRef(null);
  const lastTyping = useRef(0);
  useEffect(() => { if (tail.current) tail.current.scrollTop = tail.current.scrollHeight; }, [messages]);
  async function submit(event) {
    event.preventDefault();
    if (!text.trim()) return;
    try { await send('chat:message', { text }); setText(''); suppress(send('chat:typing', { typing: false }, true)); } catch { /* Preserve unsent text. */ }
  }
  const typing = Object.values(typers).filter(Boolean).map((person) => person.name);
  return <div className="room-panel"><div className="panel-heading"><div><h3>Room chat</h3><p>{typing.length ? typing.join(', ') + ' typing…' : 'Send a message to the room'}</p></div></div>
    <div className="messages" ref={tail} aria-live="polite">{messages.length ? messages.map((item) => <div className="message" key={item._id}>
      <Avatar user={item.userId} /><div><strong>{item.userId?.name || 'Former member'}</strong> <time dateTime={item.at}>{dateTime(item.at)}</time><p>{item.text}</p></div>
    </div>) : <p className="muted">No messages yet.</p>}</div>
    <form className="chat-form" onSubmit={submit}><input aria-label="Message" value={text} maxLength="500" disabled={member.muted} placeholder={member.muted ? 'Chat is muted' : 'Write a message…'} onChange={(event) => {
      setText(event.target.value);
      if (Date.now() - lastTyping.current >= 1500) {
        lastTyping.current = Date.now();
        suppress(send('chat:typing', { typing: Boolean(event.target.value) }, true));
      }
    }} /><button className="button primary" disabled={member.muted || !text.trim()}>Send</button></form>
  </div>;
}

function SettingsDialog({ room, send, accept, close }) {
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [ending, setEnding] = useState(false);
  async function submit(event) {
    event.preventDefault();
    setSaving(true);
    try { accept(await api.patch('/rooms/' + room.code + '/settings', Object.fromEntries(new FormData(event.currentTarget)))); close(); }
    catch (error) { setError(error.message); }
    finally { setSaving(false); }
  }
  return <Modal title="Room settings" onClose={close}>
    <form className="form" onSubmit={submit}>
      <label>Room name<input name="name" defaultValue={room.name} minLength="2" maxLength="60" required /></label>
      <label>Cover image URL<input name="coverUrl" type="url" defaultValue={room.coverUrl} /></label>
      <label>Visibility<select name="visibility" defaultValue={room.visibility}><option value="PUBLIC">Public</option><option value="PRIVATE">Private</option></select></label>
      <label>Who can add songs<select name="whoCanAdd" defaultValue={room.settings.whoCanAdd}><option value="EVERYONE">Everyone</option><option value="DJS">Host and DJs</option><option value="HOST">Host only</option></select></label>
      <label>Vote-to-skip percentage<input name="skipThresholdPct" type="number" min="1" max="100" defaultValue={room.settings.skipThresholdPct} required /></label>
      {error && <p role="alert" className="error">{error}</p>}
      <button className="button primary" disabled={saving}>Save settings</button>
    </form>
    <div className="actions modal-actions"><button className="button secondary" onClick={() => setUploading(!uploading)}>Private library upload</button><button className="button danger" onClick={() => ending ? suppress(send('room:close')) : setEnding(true)}>{ending ? 'Confirm end room' : 'End room'}</button></div>
    {uploading && <Upload path={'/rooms/' + room.code + '/tracks'} onSaved={() => setUploading(false)} />}
  </Modal>;
}

function HistoryDialog({ code, close }) {
  const result = useRequest((signal) => api.get('/rooms/' + code + '/history', { signal }), [code]);
  return <Modal title="Room history" onClose={close}><Status {...result} empty={!result.data?.items.length} text="No tracks played yet.">
    <ul className="simple-list">{result.data?.items.map((item) => <li key={item._id}><strong>{item.trackId?.title || 'Unavailable track'}</strong><small>{item.trackId?.artist} · {dateTime(item.startedAt)}{item.addedBy ? ' · Added by ' + item.addedBy.name : ''}{item.skipped ? ' · Skipped' : ''}</small></li>)}</ul>
  </Status></Modal>;
}

function Player({ room, connected, clock, controller, send, reactions, muted, browse }) {
  const track = room?.playback?.trackId;
  const player = usePlayer({ playback: room?.playback, clock, connected, activeTrack: track, nextTrack: room?.queue?.[0]?.trackId, send });
  const { driftMs, rate, position } = player.metrics;
  const magnitude = Math.abs(driftMs ?? 0);
  const control = (action, data = {}) => suppress(send('playback:command', { action, ...data }));
  const artUrl = track?.coverUrl || room?.coverUrl;
  const [color, setColor] = useState('');
  useEffect(() => {
    if (!artUrl) { setColor(''); return; }
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 1;
        canvas.height = 1;
        const context = canvas.getContext('2d');
        context.drawImage(image, 0, 0, 1, 1);
        const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
        setColor('rgb(' + r + ' ' + g + ' ' + b + ' / 30%)');
      } catch { setColor(''); }
    };
    image.onerror = () => setColor('');
    image.src = artUrl;
    return () => { image.onload = null; image.onerror = null; };
  }, [artUrl]);
  const maximum = track?.durationMs || 1;
  const [scrub, setScrub] = useState(null);
  const value = scrub ?? Math.min(maximum, position);
  function commitSeek(event) {
    if (scrub == null) return;
    control('SEEK', { positionMs: Number(event.currentTarget.value) });
    setScrub(null);
  }
  return <section className="player" style={{ '--art-color': color || undefined }}>
    <audio ref={player.audioRef} preload="auto" playsInline crossOrigin="anonymous" onError={player.onError} />
    <div className="player-art"><Artwork url={artUrl} name={track?.title} className="album" />
      <AnimatePresence>{reactions.map(({ id, emoji }, index) => <motion.span key={id} aria-hidden="true" className="floating-reaction" style={{ left: (28 + (index % 5) * 10) + '%' }} initial={{ opacity: 0, y: 0, scale: 0.8 }} animate={{ opacity: [0, 1, 1, 0], y: -125, scale: 1.4 }} transition={{ duration: 2 }}>{emoji}</motion.span>)}</AnimatePresence>
      {player.canUnlock && <div className="unlock"><button className="button primary" onClick={() => void player.unlock()}><Headphones size={19} /> Tap to start listening</button></div>}
    </div>
    <div className="now-playing"><span className="overline">{track ? 'NOW PLAYING' : 'ROOM PLAYER'}</span><h2>{track?.title || 'Ready when you are'}</h2>
      {track ? <><p>{track.artist}{track.album && ' · ' + track.album} {room.playback.addedBy && ' · Added by ' + room.playback.addedBy.name}</p><p className="attribution">{track.licenceUrl ? <a href={track.licenceUrl} target="_blank" rel="noreferrer">{track.licence}</a> : track.licence} · {track.attribution}</p></> : <button className="button secondary" onClick={browse}><Plus size={17} /> Add a song</button>}
    </div>
    <div className="timeline"><span>{duration(value)}</span><input type="range" aria-label="Track position" min="0" max={maximum} step="1" value={value} disabled={!controller || !track || !connected} onChange={(event) => setScrub(Number(event.target.value))} onPointerUp={commitSeek} onKeyUp={commitSeek} onBlur={commitSeek} style={{ '--fill': (value / maximum * 100) + '%' }} /><span>{duration(track?.durationMs)}</span></div>
    <div className="transport">
      <div className="play-buttons"><button className="play-button" disabled={!controller || !connected || !track && !room?.queue?.length} aria-label={room?.playback?.isPlaying ? 'Pause room playback' : 'Play in room'} onClick={() => control(room.playback.isPlaying ? 'PAUSE' : 'PLAY')}>{room?.playback?.isPlaying ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}</button>
        <button className="icon-btn" aria-label="Skip track" disabled={!controller || !connected || !track && !room?.queue?.length} onClick={() => control('SKIP')}><SkipForward size={22} /></button></div>
      <label className="volume"><Volume2 size={18} /><input aria-label="Device volume" type="range" min="0" max="1" step=".01" value={player.volume} onChange={(event) => player.setVolume(Number(event.target.value))} /></label>
    </div>
    <div className="metrics">
      <span className={cx('drift', driftMs != null && (magnitude < 100 ? 'green' : magnitude < 300 ? 'amber' : 'red'))}><AudioLines size={15} /> {driftMs === null ? '—' : Math.round(driftMs) + ' ms drift'}</span>
      <span>{clock ? Math.round(clock.rttMs) + ' ms RTT' : 'RTT —'}</span><span>{clock ? Math.round(clock.offsetMs) + ' ms offset' : 'Offset —'}</span><span>{rate.toFixed(2)}×</span>
      <span>{connected ? player.status : 'Reconnecting'}</span>
      {player.status.includes('failed') && <button className="text-button" onClick={player.reload}>Retry audio</button>}
    </div>
    <div className="reactions" aria-label="Send a reaction">{emojis.map((emoji) => <button key={emoji} className="icon-btn" disabled={!connected || muted} onClick={() => suppress(send('reaction', { emoji }))} aria-label={'React ' + emoji}>{emoji}</button>)}</div>
  </section>;
}

function Room({ code, token, user }) {
  const { room, connection, clock, messages, typers, reactions, devices, error, evicted, send, accept } = useRoom(code, token);
  const [tab, setTab] = useState('Queue');
  const [dialog, setDialog] = useState('');
  const navigate = useNavigate();
  const location = useLocation();
  const consumed = useRef('');
  const lastPresence = useRef(null);
  const member = room?.members.find((entry) => same(entry.userId, user));
  const connected = connection === 'Connected';
  const controller = ['HOST', 'DJ'].includes(member?.role);
  const browse = () => setDialog('browse');
  useEffect(() => {
    if (!room || !connected) return;
    const current = new Map(room.members.filter((entry) => entry.online && !same(entry.userId, user)).map((entry) => [entry.userId._id, entry.userId.name]));
    const previous = lastPresence.current;
    lastPresence.current = current;
    if (!previous) return;
    const joined = [...current].filter(([id]) => !previous.has(id)).map(([, name]) => name);
    const left = [...previous].filter(([id]) => !current.has(id)).map(([, name]) => name);
    if (joined.length) toast(joined.length === 1 ? joined[0] + ' joined the room' : joined.length + ' listeners joined');
    if (left.length) toast(left.length === 1 ? left[0] + ' went offline' : left.length + ' listeners went offline');
  }, [room, connected, user]);
  useEffect(() => {
    const trackId = location.state?.queueTrackId;
    if (!connected || !trackId || consumed.current === location.key) return;
    consumed.current = location.key;
    send('queue:add', { trackId }).then(() => toast.success('Added to the queue')).catch(() => {});
    navigate(location.pathname + location.search, { replace: true, state: null });
  }, [connected, location, navigate, send]);
  async function share() {
    const url = new URL('/room/' + code + '?invite=1', location.origin).href;
    try { await navigator.clipboard.writeText(url); toast.success('Invitation link copied'); }
    catch { setDialog('share'); }
  }
  if (evicted) return <section className="panel"><h1>{evicted}</h1><Link className="button secondary" to="/">Back to discovery</Link></section>;
  if (!room || !member) return <Status loading={!error} error={error} text="Joining the room…" />;
  return <>
    <div className="room-top"><div><div className="room-label"><span className={cx('signal-dot', !connected && 'offline')} /> {connection} · {room.visibility.toLowerCase()} room</div><h1>{room.name}</h1><p>Room code <strong>{code}</strong></p></div>
      <div className="actions"><button className="button secondary" onClick={share}><Link2 size={17} /> Invite</button>
        <button className="icon-btn" aria-label="Room history" onClick={() => setDialog('history')}><History size={19} /></button>
        {member.role === 'HOST' && <button className="icon-btn" aria-label="Room settings" onClick={() => setDialog('settings')}><Settings size={19} /></button>}
        <button className="icon-btn" aria-label="Leave room" onClick={async () => { try { await send('room:leave'); navigate('/'); } catch { /* Feedback is shown by the room connection. */ } }}><LogOut size={19} /></button></div>
    </div>
    <div className="room-layout">
      <Player room={room} connected={connected} clock={clock} controller={controller} send={send} reactions={reactions} muted={member.muted} browse={browse} />
      <aside className="room-side">
        <div className="tab-list" role="group" aria-label="Room panels">{[['Queue', ListMusic], ['Members', UsersRound], ['Chat', MessageCircle]].map(([name, Icon]) => <button key={name} aria-pressed={tab === name} onClick={() => setTab(name)}><Icon size={17} /> {name}</button>)}</div>
        {tab === 'Queue' && <Queue room={room} user={user} controller={controller} send={send} browse={browse} />}
        {tab === 'Members' && <Members room={room} member={member} send={send} />}
        {tab === 'Chat' && <Chat messages={messages} typers={typers} member={member} send={send} />}
        <div className="skip-box"><div><strong>Vote to skip</strong><p>{room.skip.votes} / {room.skip.needed} votes needed</p></div><button className="button secondary" aria-pressed={room.skip.voters.some((id) => same(id, user))} disabled={!room.playback.trackId || !connected} onClick={() => suppress(send('skip:vote', { playId: room.playback.playId }))}><SkipForward size={17} /> Vote</button></div>
        {member.role === 'HOST' && <details className="debug"><summary>Device sync diagnostics</summary>
          {Object.values(devices).length ? <ul className="simple-list">{Object.values(devices).map((device) => <li key={device.socketId}><strong>{device.name}</strong><small>{Math.round(device.driftMs)} ms drift · {Math.round(device.rttMs)} ms RTT · {Math.round(device.offsetMs)} ms offset · {device.rate.toFixed(2)}×</small></li>)}</ul> : <p className="muted">Measurements appear during playback.</p>}
        </details>}
      </aside>
    </div>
    {dialog === 'browse' && <Modal title="Add to the queue" onClose={() => setDialog('')}><Library roomCode={code} compact add={async (track) => {
      try { await send('queue:add', { trackId: track._id }); toast.success('Added to the queue'); } catch { /* Room reports the error. */ }
    }} /></Modal>}
    {dialog === 'history' && <HistoryDialog code={code} close={() => setDialog('')} />}
    {dialog === 'settings' && member.role === 'HOST' && <SettingsDialog room={room} send={send} accept={accept} close={() => setDialog('')} />}
    {dialog === 'share' && <Modal title="Invitation link" onClose={() => setDialog('')}><input aria-label="Invitation link" readOnly value={new URL('/room/' + code + '?invite=1', location.origin).href} onFocus={(event) => event.target.select()} /></Modal>}
  </>;
}

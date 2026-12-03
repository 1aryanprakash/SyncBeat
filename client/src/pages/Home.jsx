import { useFormStatus } from 'react-dom';
import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ArrowUpRight, AudioLines, Headphones, KeyRound, Plus, Radio, UsersRound } from 'lucide-react';
import { motion } from 'framer-motion';
import toast from 'react-hot-toast';
import { api, useSession } from '../api.js';
import { Artwork, Modal, Status, roomPath, useRequest } from '../ui.jsx';

function CreateSubmit() {
  const { pending } = useFormStatus();
  return <button type="submit" className="button primary" disabled={pending}>{pending ? 'Creating room…' : 'Create room'}</button>;
}
function CreateRoom({ close }) {
  const navigate = useNavigate();
  const [error, setError] = useState('');
  async function submit(form) {
    setError('');
    try {
      const { code } = await api.post('/rooms', Object.fromEntries(form));
      toast.success('Listening room created');
      navigate(roomPath(code));
    } catch (err) { setError(err.message); }
  }
  return <Modal title="Create a room" onClose={close}>
    <form className="form" action={submit}>
      <label>Room name<input name="name" minLength="2" maxLength="60" required placeholder="Late Night Sessions" autoFocus /></label>
      <label>Visibility<select name="visibility"><option value="PUBLIC">Public</option><option value="PRIVATE">Private · invite only</option></select></label>
      <label>Cover image URL <span className="muted">(optional)</span><input name="coverUrl" type="url" placeholder="https://…" /></label>
      {error && <p role="alert" className="error">{error}</p>}
      <CreateSubmit />
    </form>
  </Modal>;
}

export function Home() {
  const navigate = useNavigate();
  const user = useSession((state) => state.user);
  const location = useLocation();
  const [creating, setCreating] = useState(Boolean(user && location.state?.create));
  const [joining, setJoining] = useState(false);
  const [page, setPage] = useState(1);
  const rooms = useRequest((signal) => api.get('/rooms/public', { signal, params: { page, limit: 9 } }), [page], 15_000);
  const stats = useRequest((signal) => user ? api.get('/users/me/stats', { signal }) : Promise.resolve(null), [user]);
  const createRoom = () => {
    if (!user) return navigate('/login', { state: { next: '/', create: true } });
    if (user.isGuest) return navigate('/register');
    setCreating(true);
  };
  function joinRoom(event) {
    event.preventDefault();
    const code = new FormData(event.currentTarget).get('code').trim().toUpperCase();
    navigate(roomPath(code) + '?invite=1');
  }
  return <>
    <motion.section className="hero" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
      <div className="hero-art" aria-hidden="true"><div className="vinyl"><i /></div></div>
      <div className="hero-content">
        <div className="hero-kicker"><span className="signal-dot" /> LIVE LISTENING ROOMS</div>
        <h1>Good music.<br /><em>Better together.</em></h1>
        <p>Start a room, invite your people, and listen to the same track in sync.</p>
        <div className="actions"><button className="button primary" onClick={createRoom}><Plus size={19} /> Create a room</button>
          <button className="button secondary" onClick={() => setJoining(true)}><KeyRound size={17} /> Join with code</button></div>
      </div>
    </motion.section>
    <section className="content-section">
      <div className="section-heading"><div className="section-icon"><Radio size={23} /></div>
        <div><h2>Public rooms</h2><p>Drop into a live listening session.</p></div>
        {rooms.data && <span className="indicator"><span className="signal-dot" /> {rooms.data.liveListeners} listening now</span>}
      </div>
      <Status loading={rooms.loading} error={rooms.error}>
        {rooms.data?.items.length > 0 ? <div className="room-grid">{rooms.data.items.map((room) =>
          <Link className="room-card" key={room.code} to={roomPath(room.code)}>
            <Artwork url={room.coverUrl || room.playback?.trackId?.coverUrl} name={room.name} icon={Headphones} />
            <div><h3>{room.name}</h3><p>{room.playback?.trackId ? room.playback.trackId.title + ' · ' + room.playback.trackId.artist : 'Waiting for a track'}</p></div>
            <span className="room-card-meta"><UsersRound size={15} /> {room.listeners}<ArrowUpRight size={16} /></span>
          </Link>)}</div> :
          <div className="empty-room"><span className="empty-icon"><Headphones size={26} /></span><div><h3>It's quiet in here</h3><p>Start a public room and get the music going.</p></div><button onClick={createRoom} className="button secondary"><Plus size={17} /> Create a room</button></div>}
        {rooms.data?.totalPages > 1 && <div className="pager"><button className="button secondary" onClick={() => setPage(page - 1)} disabled={page === 1}>Previous</button><span>{page} / {rooms.data.totalPages}</span><button className="button secondary" onClick={() => setPage(page + 1)} disabled={page >= rooms.data.totalPages}>Next</button></div>}
      </Status>
    </section>
    {user && <section className="content-section"><div className="section-heading"><div className="section-icon"><AudioLines size={23} /></div><div><h2>Recently joined</h2><p>Pick up where you left off.</p></div></div>
      <Status loading={stats.loading} error={stats.error} empty={!stats.data?.rooms.length} text="Your rooms will appear here.">
        <div className="room-grid">{stats.data?.rooms.filter((visit) => visit.roomId).map(({ roomId: room }) =>
          <Link className="room-card" key={room.code} to={roomPath(room.code)}><Artwork url={room.coverUrl} /><div><h3>{room.name}</h3><p>{room.status === 'ACTIVE' ? 'Open room' : 'Ended'}</p></div></Link>)}</div>
      </Status>
    </section>}
    {creating && <CreateRoom close={() => setCreating(false)} />}
    {joining && <Modal title="Join a room" onClose={() => setJoining(false)}><form className="form" onSubmit={joinRoom}>
      <label>Room code<input name="code" required pattern="[A-Za-z0-9]{8}" placeholder="Eight-character code" autoFocus /></label>
      <button className="button primary" type="submit">Join room</button></form></Modal>}
  </>;
}

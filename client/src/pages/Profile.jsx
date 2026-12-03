import { Headphones, UserRound } from 'lucide-react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { Avatar, Status, roomPath, useRequest } from '../ui.jsx';

export function Profile() {
  const stats = useRequest((signal) => api.get('/users/me/stats', { signal }), []);
  return <Status {...stats}>{stats.data && <>
    <header className="page-heading"><span className="section-icon"><UserRound /></span><div><h1>Your profile</h1><p>Your SyncBeat listening activity.</p></div></header>
    <div className="stat-grid"><article className="panel stat"><span><Avatar user={stats.data.user} /> {stats.data.user.role === 'ADMIN' && 'Administrator'}</span><strong>{stats.data.user.name}</strong></article>
      <article className="panel stat"><span><Headphones size={18} /> Listening minutes</span><strong>{stats.data.minutesListened.toFixed(1)}</strong></article>
      <article className="panel stat"><span>Rooms joined</span><strong>{stats.data.roomCount}</strong></article></div>
    <div className="profile-grid">
      <section className="panel"><h2>Recently played</h2><Status empty={!stats.data.recent.length} text="Start listening to build your history."><ul className="simple-list">{stats.data.recent.map((entry) => <li key={entry._id}><strong>{entry.trackId?.title || 'Unavailable track'}</strong><small>{entry.trackId?.artist} · {new Date(entry.heardAt).toLocaleDateString()}</small></li>)}</ul></Status></section>
      <section className="panel"><h2>Most listened</h2><Status empty={!stats.data.topTracks.length} text="Your top tracks will appear here."><ul className="simple-list">{stats.data.topTracks.map((entry) => <li key={entry._id}><strong>{entry.trackId?.title || 'Unavailable track'}</strong><small>{entry.trackId?.artist} · {(entry.milliseconds / 60_000).toFixed(1)} min</small></li>)}</ul></Status></section>
      <section className="panel"><h2>Recent rooms</h2><Status empty={!stats.data.rooms.length} text="Rooms you join will appear here."><ul className="simple-list">{stats.data.rooms.map(({ _id, roomId }) => roomId && <li key={_id}>{roomId.status === 'ACTIVE' ? <Link to={roomPath(roomId.code)}>{roomId.name}</Link> : <strong>{roomId.name} · Ended</strong>}</li>)}</ul></Status></section>
    </div>
  </>}</Status>;
}

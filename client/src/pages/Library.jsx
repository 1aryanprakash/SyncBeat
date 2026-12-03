import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AudioLines, ChevronLeft, ChevronRight, LibraryBig, Pause, Play, Plus, Search } from 'lucide-react';
import toast from 'react-hot-toast';
import { api, trackTicket } from '../api.js';
import { Artwork, Status, duration, roomPath, useRequest } from '../ui.jsx';

export function LibraryPage() {
  const navigate = useNavigate();
  const [code, setCode] = useState('');
  const stats = useRequest((signal) => api.get('/users/me/stats', { signal }), []);
  const rooms = stats.data?.rooms.map((visit) => visit.roomId).filter((room) => room?.status === 'ACTIVE') || [];
  return <>
    {rooms.length > 0 && <div className="library-destination"><label>Queue destination <select value={code} onChange={(event) => setCode(event.target.value)}>
      <option value="">Choose a room</option>{rooms.map((room) => <option key={room.code} value={room.code}>{room.name}</option>)}
    </select></label></div>}
    <Library roomCode={code || undefined} add={code ? (track) => navigate(roomPath(code), { state: { queueTrackId: track._id } }) : undefined} />
  </>;
}

export function Library({ roomCode, add, compact = false }) {
  const [filters, setFilters] = useState({ search: '', genre: '', mood: '', page: 1 });
  const [search, setSearch] = useState('');
  const [preview, setPreview] = useState('');
  const [busy, setBusy] = useState('');
  const player = useRef(null);
  const timer = useRef(null);
  const generation = useRef(0);
  const limit = compact ? 8 : 12;
  const result = useRequest((signal) => api.get('/tracks', { signal, params: { ...filters, limit, room: roomCode } }), [filters, roomCode, limit]);
  useEffect(() => {
    const debounce = setTimeout(() => setFilters((current) => ({ ...current, search, page: 1 })), 220);
    return () => clearTimeout(debounce);
  }, [search]);
  useEffect(() => () => {
    generation.current += 1;
    clearTimeout(timer.current);
  }, []);
  function stopPreview() {
    generation.current += 1;
    clearTimeout(timer.current);
    player.current?.pause();
    setPreview('');
    setBusy('');
  }
  async function playPreview(track) {
    if (preview === track._id || busy === track._id) return stopPreview();
    stopPreview();
    const request = generation.current;
    setBusy(track._id);
    try {
      const { url } = await trackTicket(track._id);
      if (request !== generation.current || !player.current) return;
      const audio = player.current;
      audio.src = url;
      await audio.play();
      if (request !== generation.current) return;
      setPreview(track._id);
      timer.current = setTimeout(stopPreview, 10_000);
    } catch (error) { if (request === generation.current) toast.error(error.message); }
    finally { if (request === generation.current) setBusy(''); }
  }

  const setFilter = (key, value) => setFilters((last) => ({ ...last, [key]: value, page: key === 'page' ? value : 1 }));
  return <section className={compact ? 'library compact' : 'library'}>
    {!compact && <header className="page-heading"><span className="section-icon"><LibraryBig /></span><div><h1>Music library</h1><p>Discover licensed tracks to listen to together.</p></div></header>}
    <div className="filters">
      <label className="search"><Search size={18} /><input aria-label="Search by song or artist" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search songs or artists" /></label>
      <select aria-label="Genre" value={filters.genre} onChange={(event) => setFilter('genre', event.target.value)}><option value="">All genres</option>{result.data?.genres.map((genre) => <option key={genre}>{genre}</option>)}</select>
      <select aria-label="Mood" value={filters.mood} onChange={(event) => setFilter('mood', event.target.value)}><option value="">All moods</option>{result.data?.moods.map((mood) => <option key={mood}>{mood}</option>)}</select>
    </div>
    <audio ref={player} preload="none" onEnded={stopPreview} onTimeUpdate={(event) => { if (event.currentTarget.currentTime >= 10) stopPreview(); }} />
    <Status loading={result.loading} error={result.error}>
      {!result.data?.items.length ? <div className="empty-room"><span className="empty-icon"><AudioLines /></span><div><h3>{search || filters.genre || filters.mood ? 'No matching tracks' : 'The library is empty'}</h3><p>{search || filters.genre || filters.mood ? 'Try another search or clear the filters.' : 'Licensed tracks will appear here once they are added.'}</p></div></div> :
        <div className="track-grid">{result.data.items.map((track) => <article className="track-card" key={track._id}>
          <Artwork url={track.coverUrl} name={track.title} />
          <div className="track-details"><h3>{track.title}</h3><p>{track.artist} · {track.genre} · {duration(track.durationMs)}</p>
            <p>{track.licenceUrl ? <a href={track.licenceUrl} target="_blank" rel="noreferrer">{track.licence}</a> : track.licence} · {track.attribution}</p></div>
          <div className="track-actions"><button className="icon-btn" aria-label={preview === track._id ? 'Pause preview' : 'Preview ' + track.title} onClick={() => playPreview(track)} disabled={busy === track._id}>{preview === track._id ? <Pause size={18} /> : <Play size={18} />}</button>
            {add && <button className="icon-btn" aria-label={'Queue ' + track.title} onClick={() => void add(track)}><Plus size={19} /></button>}</div>
        </article>)}</div>}
      {result.data?.totalPages > 1 && <div className="pager"><button className="icon-btn" aria-label="Previous page" disabled={filters.page <= 1} onClick={() => setFilter('page', filters.page - 1)}><ChevronLeft /></button><span>{filters.page} / {result.data.totalPages}</span><button className="icon-btn" aria-label="Next page" disabled={filters.page >= result.data.totalPages} onClick={() => setFilter('page', filters.page + 1)}><ChevronRight /></button></div>}
    </Status>
  </section>;
}

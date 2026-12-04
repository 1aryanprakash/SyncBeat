import { useState } from 'react';
import { ShieldCheck, UploadCloud } from 'lucide-react';
import toast from 'react-hot-toast';
import { api } from '../api.js';
import { Status, useRequest } from '../ui.jsx';

const licences = ['CC0 1.0', 'CC BY 3.0', 'CC BY 4.0', 'CC BY-SA 3.0', 'CC BY-SA 4.0', 'CC BY-NC 3.0', 'CC BY-NC 4.0', 'CC BY-NC-SA 3.0', 'CC BY-NC-SA 4.0', 'Pixabay Content License', 'Original recording — permission granted'];

export function Upload({ path, onSaved }) {
  const [pending, setPending] = useState(false);
  const [progress, setProgress] = useState(null);
  const [error, setError] = useState('');
  const [source, setSource] = useState('OWN');
  async function submit(event) {
    event.preventDefault();
    if (pending) return;
    const form = event.currentTarget;
    const input = new FormData(form);
    for (const [key, value] of [...input]) if (value === '' || value instanceof File && !value.size) input.delete(key);
    setError('');
    if (!input.get('audio')) return setError('Choose a non-empty audio file.');
    if (input.get('audio').size > 25 * 1024 * 1024) return setError('Audio must be 25 MB or smaller.');
    if (input.get('cover')?.size > 5 * 1024 * 1024) return setError('Cover artwork must be 5 MB or smaller.');
    setPending(true);
    setProgress(null);
    try {
      await api.post(path, input, { onUploadProgress: ({ progress: sent }) => {
        if (Number.isFinite(sent)) setProgress(Math.min(100, Math.round(sent * 100)));
      } });
      form.reset();
      setSource('OWN');
      toast.success('Track added to the library');
      onSaved?.();
    } catch (error) { setError(error.message); }
    finally { setPending(false); }
  }
  return <form className="form upload-form" onSubmit={submit}>
    <label>Audio file<input type="file" name="audio" accept="audio/*" required /></label>
    <label>Cover art<input type="file" name="cover" accept="image/jpeg,image/png,image/webp" /></label>
    <label>Title<input name="title" placeholder="Read from audio metadata if blank" maxLength="150" /></label>
    <label>Artist<input name="artist" placeholder="Read from audio metadata if blank" maxLength="150" /></label>
    <label>Album<input name="album" maxLength="150" /></label>
    <label>Genre<input name="genre" required maxLength="60" /></label>
    <label>Moods<input name="moods" placeholder="Separate moods with commas" maxLength="300" /></label>
    <label>Source<select name="source" value={source} onChange={(event) => setSource(event.target.value)}>{['OWN', 'JAMENDO', 'FMA', 'PIXABAY'].map((value) => <option key={value}>{value}</option>)}</select></label>
    <label>Source URL<input name="sourceUrl" type="url" required={source !== 'OWN'} /></label>
    <label>Licence<select name="licence" required defaultValue=""><option value="" disabled>Select a licence</option>{licences.map((licence) => <option key={licence}>{licence}</option>)}</select></label>
    <label>Licence URL<input name="licenceUrl" type="url" required={source !== 'OWN'} /></label>
    <label>Attribution<input name="attribution" minLength="3" maxLength="500" required /></label>
    {error && <p className="error" role="alert">{error}</p>}
    {pending && <div className="upload-progress">
      <progress max="100" value={progress ?? undefined} aria-label="File upload progress" />
      <p role="status">{progress === 100 ? 'Saving track to the library…' : 'Uploading files…'}</p>
    </div>}
    <button className="button primary" disabled={pending}><UploadCloud size={18} /> {pending ? 'Uploading…' : 'Upload track'}</button>
  </form>;
}

export function Admin() {
  const [tab, setTab] = useState('tracks');
  const [version, setVersion] = useState(0);
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState(null);
  const [confirm, setConfirm] = useState('');
  const refresh = () => setVersion((current) => current + 1);
  const stats = useRequest((signal) => api.get('/admin/stats', { signal }), [version]);
  const list = useRequest((signal) => api.get('/admin/' + tab, { signal, params: { page, limit: 16 } }), [tab, version, page]);
  async function change(method, path, payload) {
    try { await api[method](path, payload); toast.success('Changes saved'); setEditing(null); refresh(); }
    catch (error) { toast.error(error.message); }
  }
  return <>
    <header className="page-heading"><span className="section-icon"><ShieldCheck /></span><div><h1>Admin dashboard</h1><p>Manage music, accounts and rooms.</p></div></header>
    <Status {...stats}><div className="stat-grid">{[['Accounts', 'users'], ['Active tracks', 'tracks'], ['Active rooms', 'activeRooms']].map(([label, key]) =>
      <article className="panel stat" key={key}><span>{label}</span><strong>{stats.data?.[key] ?? '—'}</strong></article>)}</div></Status>
    <div className="admin-layout"><section className="panel"><h2>Global library upload</h2><Upload path="/admin/tracks" onSaved={refresh} /></section>
      <section className="panel"><div className="tab-list" role="group" aria-label="Admin sections">{['tracks', 'users', 'rooms'].map((value) => <button key={value} aria-pressed={tab === value} onClick={() => { setTab(value); setPage(1); setEditing(null); setConfirm(''); }}>{value}</button>)}</div>
        <Status {...list} empty={!list.data?.items.length} text="No records yet."><ul className="simple-list">{list.data?.items.map((item) =>
          <li key={item._id}><strong>{item.title || item.name}</strong><small>{item.licence || item.email || item.code} · {item.status || (item.isActive ?? !item.disabled ? 'Active' : 'Inactive')}</small>
            <div className="actions">{tab === 'tracks' && <><button className="button secondary" onClick={() => setEditing(item)} aria-pressed={editing?._id === item._id}>Edit licence</button><button className="button secondary" onClick={() => void change('patch', '/admin/tracks/' + item._id, { isActive: !item.isActive })}>{item.isActive ? 'Deactivate' : 'Activate'}</button></>}
              {tab === 'users' && <button className="button secondary" onClick={() => void change('patch', '/admin/users/' + item._id, { disabled: !item.disabled })}>{item.disabled ? 'Enable account' : 'Disable account'}</button>}
              {tab === 'rooms' && item.status === 'ACTIVE' && <button className="button danger" onClick={() => confirm === item._id ? void change('delete', '/admin/rooms/' + item.code) : setConfirm(item._id)}>{confirm === item._id ? 'Confirm close' : 'Close room'}</button>}</div>
            {editing?._id === item._id && <form className="form" onSubmit={(event) => {
              event.preventDefault();
              const input = Object.fromEntries(new FormData(event.currentTarget));
              if (!input.licenceUrl) delete input.licenceUrl;
              void change('patch', '/admin/tracks/' + item._id, input);
            }}><label>Licence<select name="licence" defaultValue={item.licence}>{licences.map((licence) => <option key={licence}>{licence}</option>)}</select></label>
              <label>Licence URL<input name="licenceUrl" type="url" defaultValue={item.licenceUrl} /></label><label>Attribution<input name="attribution" required minLength="3" maxLength="500" defaultValue={item.attribution} /></label>
              <button className="button primary">Save licence</button></form>}
          </li>)}</ul>
          {list.data?.totalPages > 1 && <div className="pager"><button className="button secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button><span>{page} / {list.data.totalPages}</span><button className="button secondary" disabled={page >= list.data.totalPages} onClick={() => setPage(page + 1)}>Next</button></div>}
        </Status>
      </section>
    </div>
  </>;
}

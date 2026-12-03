import { useEffect, useRef, useState } from 'react';
import { AudioLines, Disc3, X, LoaderCircle } from 'lucide-react';

export const duration = (milliseconds = 0) => {
  const seconds = Math.floor(Math.max(0, milliseconds) / 1000);
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
};
export const dateTime = (value) => new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(new Date(value));
export const roomPath = (code) => '/room/' + code;
export const cx = (...names) => names.filter(Boolean).join(' ');

export function Brand() {
  return <span className="brand"><span className="brand-mark"><AudioLines size={22} /></span>Sync<span>Beat</span></span>;
}
export function Artwork({ url, name = '', className, icon: Icon = Disc3 }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [url]);
  return <div className={cx('artwork', className)}>
    {url && !failed ? <img src={url} alt={name ? name + ' cover' : ''} crossOrigin="anonymous" onError={(event) => {
      const element = event.currentTarget;
      if (element.crossOrigin !== null) {
        element.removeAttribute('crossorigin');
        element.src = url;
      } else setFailed(true);
    }} /> : <Icon aria-hidden="true" />}
  </div>;
}
export function Avatar({ user }) {
  return <span className="avatar" aria-hidden="true">{user?.avatar ? <img src={user.avatar} alt="" /> : (user?.name || '?').slice(0, 1).toUpperCase()}</span>;
}
export function Status({ loading, error, empty, text, children }) {
  if (loading) return <div className="status" role="status"><LoaderCircle className="spinner" />{text || 'Loading…'}</div>;
  if (error) return <div className="status error" role="alert">{error}</div>;
  if (empty) return <div className="status">{text || 'Nothing here yet.'}</div>;
  return children;
}
export function Modal({ title, onClose, children }) {
  const ref = useRef(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} onCancel={(event) => { event.preventDefault(); onClose(); }}>
    <div className="modal-header"><h2>{title}</h2><button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><X size={20} /></button></div>
    {children}
  </dialog>;
}
export function useRequest(load, dependencies, pollMs = 0) {
  const [result, setResult] = useState({ loading: true, data: null, error: '' });
  useEffect(() => {
    const controller = new AbortController();
    setResult((last) => ({ ...last, loading: true, error: '' }));
    function refresh() {
      load(controller.signal).then((data) => {
        if (!controller.signal.aborted) setResult({ data, loading: false, error: '' });
      }).catch((error) => {
        if (!controller.signal.aborted) {
          setResult((current) => ({ data: current.data, loading: false, error: current.data ? '' : error.message }));
        }
      });
    }
    refresh();
    const timer = pollMs ? setInterval(refresh, pollMs) : null;
    return () => { controller.abort(); clearInterval(timer); };
  }, dependencies);
  return result;
}

import { lazy, Suspense, useEffect } from 'react';
import { Link, NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AudioLines, Compass, Headphones, LibraryBig, LogIn, LogOut, ShieldCheck, UserRound } from 'lucide-react';
import { Toaster } from 'react-hot-toast';
import { api, restoreSession, useSession } from './api.js';
import { Avatar, Brand, Status } from './ui.jsx';
import { Home } from './pages/Home.jsx';
import { Auth } from './pages/Auth.jsx';
import { LibraryPage } from './pages/Library.jsx';
const RoomRoute = lazy(() => import('./pages/Room.jsx').then(({ RoomRoute }) => ({ default: RoomRoute })));
const Profile = lazy(() => import('./pages/Profile.jsx').then(({ Profile }) => ({ default: Profile })));
const Admin = lazy(() => import('./pages/Admin.jsx').then(({ Admin }) => ({ default: Admin })));

function Protected({ children, admin }) {
  const { user, checking } = useSession();
  const location = useLocation();
  if (checking) return <Status loading text="Checking your session…" />;
  if (!user) return <Navigate to="/login" state={{ next: location.pathname + location.search }} replace />;
  if (admin && user.role !== 'ADMIN') return <Status error="Administrator access required." />;
  return children;
}

function AppNavigation({ user }) {
  return <nav className="navigation" aria-label="Main navigation">
    <NavLink to="/" end><Compass size={20} /> <span>Discover</span></NavLink>
    <NavLink to="/library"><LibraryBig size={20} /> <span>Music library</span></NavLink>
    {user && <NavLink to="/me"><UserRound size={20} /> <span>My profile</span></NavLink>}
    {user?.role === 'ADMIN' && <NavLink to="/admin"><ShieldCheck size={20} /> <span>Admin</span></NavLink>}
  </nav>;
}

export default function App() {
  const { user, checking, clear } = useSession();
  const { pathname } = useLocation();
  useEffect(() => {
    const controller = new AbortController();
    void restoreSession(controller.signal);
    return () => controller.abort();
  }, []);
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);
  async function signOut() {
    try { await api.post('/auth/logout'); } finally { clear(); }
  }
  const label = pathname.startsWith('/room/') ? 'Listening room' : pathname.startsWith('/library') ? 'Music library'
    : pathname.startsWith('/admin') ? 'Administration' : pathname === '/me' ? 'Profile' : 'Discover';
  return <div className="app-shell">
    <a className="skip-link" href="#main">Skip to content</a>
    <aside className="sidebar"><Link to="/" className="brand-link" aria-label="SyncBeat home"><Brand /></Link>
      <AppNavigation user={user} />
      <span className="sidebar-footer"><Headphones size={17} /> Listen together</span>
    </aside>
    <div className="app-body">
      <header className="topbar"><div className="topbar-label"><AudioLines size={21} /> {label}</div><Link className="mobile-brand" to="/"><Brand /></Link>
        <div className="topbar-actions">{user ? <><Link className="profile-link" to="/me"><Avatar user={user} /><span>{user.name}</span></Link><button className="icon-btn" onClick={() => void signOut().catch(() => {})} aria-label="Sign out"><LogOut size={19} /></button></> :
          !checking && <><Link className="sign-in" to="/login"><LogIn size={16} /> Sign in</Link><Link className="button primary nav-cta" to="/register">Get started</Link></>}</div>
      </header>
      <main id="main" className="main-content">
        <Suspense fallback={<Status loading />}><Routes>
          <Route path="/" element={<Home />} />
          <Route path="/login" element={<Auth key="login" />} />
          <Route path="/register" element={<Auth key="register" register />} />
          <Route path="/room/:code" element={<RoomRoute />} />
          <Route path="/library" element={<Protected><LibraryPage /></Protected>} />
          <Route path="/me" element={<Protected><Profile /></Protected>} />
          <Route path="/admin" element={<Protected admin><Admin /></Protected>} />
          <Route path="*" element={<section className="panel"><h1>Page not found</h1><Link className="button secondary" to="/">Back to discovery</Link></section>} />
        </Routes></Suspense>
      </main>
    </div>
    <Toaster position="bottom-right" toastOptions={{ style: { background: '#191923', color: '#f4f4f5', border: '1px solid #323242' } }} />
  </div>;
}

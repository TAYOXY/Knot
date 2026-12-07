import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import Logo from './components/Logo';
import AppShell from './pages/AppShell';
import ChatView from './pages/ChatView';
import EmptyChat from './pages/EmptyChat';
import Join from './pages/Join';
import Landing from './pages/Landing';
import Login from './pages/Login';
import Register from './pages/Register';
import { AuthProvider, useAuth } from './state/AuthContext';
import { ChatProvider } from './state/ChatContext';

function Splash() {
  return (
    <div className="grid min-h-dvh place-items-center bg-ink-950">
      <div className="flex flex-col items-center gap-4">
        <Logo size={48} />
        <span className="h-6 w-6 animate-spin rounded-full border-2 border-mint-400 border-t-transparent" />
      </div>
    </div>
  );
}

function RequireAuth() {
  const { user, ready } = useAuth();
  const location = useLocation();
  if (!ready) return <Splash />;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return <Outlet />;
}

function NotFound() {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-ink-950 px-6 text-center">
      <Logo size={44} />
      <h1 className="text-xl font-bold text-mist-50">This page does not exist</h1>
      <p className="max-w-sm text-sm text-mist-500">
        The link may be old, or the chat it pointed to is gone.
      </p>
      <a href="/" className="btn-primary mt-2">
        Back to Knot
      </a>
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/login" element={<Login />} />
        <Route path="/register" element={<Register />} />
        <Route path="/join/:code" element={<Join />} />

        <Route element={<RequireAuth />}>
          <Route
            path="/app"
            element={
              <ChatProvider>
                <AppShell />
              </ChatProvider>
            }
          >
            <Route index element={<EmptyChat />} />
            <Route path=":roomId" element={<ChatView />} />
          </Route>
        </Route>

        <Route path="*" element={<NotFound />} />
      </Routes>
    </AuthProvider>
  );
}

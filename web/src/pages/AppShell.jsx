import { useState } from 'react';
import { Outlet, useMatch, useNavigate } from 'react-router-dom';
import NewChatModal from '../components/NewChatModal';
import Sidebar from '../components/Sidebar';
import { cx } from '../lib/utils';

export default function AppShell() {
  const match = useMatch('/app/:roomId');
  const activeRoomId = match?.params.roomId || null;
  const [newChatOpen, setNewChatOpen] = useState(false);
  const navigate = useNavigate();

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-ink-950">
      <aside
        className={cx(
          'h-full w-full shrink-0 border-r border-white/6 bg-ink-900 md:w-[344px] md:flex lg:w-[368px]',
          activeRoomId ? 'hidden' : 'flex',
        )}
      >
        <Sidebar activeRoomId={activeRoomId} onNewChat={() => setNewChatOpen(true)} />
      </aside>

      <main className={cx('h-full min-w-0 flex-1', activeRoomId ? 'flex' : 'hidden md:flex')}>
        <Outlet context={{ openNewChat: () => setNewChatOpen(true) }} />
      </main>

      <NewChatModal
        open={newChatOpen}
        onClose={() => setNewChatOpen(false)}
        onCreated={(room) => navigate(`/app/${room.id}`)}
      />
    </div>
  );
}

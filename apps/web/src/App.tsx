import { useSyncExternalStore } from 'react';
import HistoryContainer from './screens/History/HistoryContainer';
import HistoryDetailContainer from './screens/HistoryDetail/HistoryDetailContainer';
import HomeContainer from './screens/Home/HomeContainer';
import SettingsContainer from './screens/Settings/SettingsContainer';
import SignInContainer from './screens/SignIn/SignInContainer';
import TransferDetailContainer from './screens/TransferDetail/TransferDetailContainer';

const onHashChange = (notify: () => void) => {
  window.addEventListener('hashchange', notify);
  return () => window.removeEventListener('hashchange', notify);
};

// ponytail: hash routes (`#/`, `#/history`, `#/history/<deviceUuid>`,
// `#/history/transfer/<id>`, `#/settings`), no router dependency; add
// react-router if routes outgrow this split. Home stays mounted (hidden) under
// the other pages, like the native tabs, so the room stays joined: a trusted
// device removed on either side is synced while Settings is open.
export default function App() {
  const hash = useSyncExternalStore(onHashChange, () => window.location.hash);
  const [, page, deviceUuid, transferId] = hash.split('/');
  const current =
    page === 'history' || page === 'settings' || page === 'signin'
      ? page
      : 'home';
  const link = (name: typeof current, href: string, text: string) => (
    <a href={href} aria-current={current === name ? 'page' : undefined}>
      {text}
    </a>
  );
  return (
    <>
      <header className="navbar">
        <nav aria-label="Main">
          {link('home', '#/', 'Home')}
          {link('history', '#/history', 'History')}
          {link('settings', '#/settings', 'Settings')}
        </nav>
      </header>
      <div hidden={current !== 'home'}>
        <HomeContainer />
      </div>
      {current === 'home' ? null : current === 'settings' ? (
        <SettingsContainer />
      ) : current === 'signin' ? (
        <SignInContainer />
      ) : deviceUuid === 'transfer' && transferId ? (
        // Keyed: another transfer is a new page, read fresh.
        <TransferDetailContainer key={transferId} id={transferId} />
      ) : deviceUuid ? (
        // Keyed: another device's detail is a new page, read fresh.
        <HistoryDetailContainer key={deviceUuid} deviceUuid={deviceUuid} />
      ) : (
        <HistoryContainer />
      )}
    </>
  );
}

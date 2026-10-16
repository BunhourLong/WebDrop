import { useSyncExternalStore } from 'react';
import HistoryContainer from './screens/History/HistoryContainer';
import HistoryDetailContainer from './screens/HistoryDetail/HistoryDetailContainer';
import HomeContainer from './screens/Home/HomeContainer';
import SettingsContainer from './screens/Settings/SettingsContainer';

const onHashChange = (notify: () => void) => {
  window.addEventListener('hashchange', notify);
  return () => window.removeEventListener('hashchange', notify);
};

// ponytail: hash routes (`#/`, `#/history`, `#/history/<deviceUuid>`,
// `#/settings`), no router dependency; add react-router if routes outgrow
// this split. Each page mounts on its own, so Home leaves the room while
// another page is open.
export default function App() {
  const hash = useSyncExternalStore(onHashChange, () => window.location.hash);
  const [, page, deviceUuid] = hash.split('/');
  const current = page === 'history' || page === 'settings' ? page : 'home';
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
      {current === 'home' ? (
        <HomeContainer />
      ) : current === 'settings' ? (
        <SettingsContainer />
      ) : deviceUuid ? (
        // Keyed: another device's detail is a new page, read fresh.
        <HistoryDetailContainer key={deviceUuid} deviceUuid={deviceUuid} />
      ) : (
        <HistoryContainer />
      )}
    </>
  );
}

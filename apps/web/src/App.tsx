import { useSyncExternalStore } from 'react';
import HistoryContainer from './screens/History/HistoryContainer';
import HistoryDetailContainer from './screens/HistoryDetail/HistoryDetailContainer';
import HomeContainer from './screens/Home/HomeContainer';

const onHashChange = (notify: () => void) => {
  window.addEventListener('hashchange', notify);
  return () => window.removeEventListener('hashchange', notify);
};

// ponytail: hash routes (`#/`, `#/history`, `#/history/<deviceUuid>`), no
// router dependency; add react-router if routes outgrow this split. Each page
// mounts on its own, so Home leaves the room while another page is open.
export default function App() {
  const hash = useSyncExternalStore(onHashChange, () => window.location.hash);
  const [, page, deviceUuid] = hash.split('/');
  const history = page === 'history';
  return (
    <>
      <header className="navbar">
        <nav aria-label="Main">
          <a href="#/" aria-current={history ? undefined : 'page'}>
            Home
          </a>
          <a href="#/history" aria-current={history ? 'page' : undefined}>
            History
          </a>
          <a href="#/history" aria-current={'page'}>
            Setting
          </a>
        </nav>
      </header>
      {!history ? (
        <HomeContainer />
      ) : deviceUuid ? (
        // Keyed: another device's detail is a new page, read fresh.
        <HistoryDetailContainer key={deviceUuid} deviceUuid={deviceUuid} />
      ) : (
        <HistoryContainer />
      )}
    </>
  );
}

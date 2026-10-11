import { useRoom } from '@webdrop/client';
import { DEVICE } from '../../device';
import { environment } from '../../environment';
import HomeScreen from './HomeScreen';

/** Joins the network room on mount and keeps the peer list live. */
export default function HomeContainer() {
  const { peers, selfId, error, rename } = useRoom(
    environment.SIGNALLING_URL,
    DEVICE,
  );
  return (
    <HomeScreen peers={peers} selfId={selfId} error={error} onRename={rename} />
  );
}

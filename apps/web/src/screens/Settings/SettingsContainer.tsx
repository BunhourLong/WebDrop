import { useTrustedPeers } from '@webdrop/client';
import { cloud } from '../../services/firebase';
import { storage } from '../../services/storage';
import SettingsScreen from './SettingsScreen';

/** Trusted devices; a removal also deletes the cloud copy when signed in. */
export default function SettingsContainer() {
  const { trusted, forget } = useTrustedPeers(storage, cloud?.roomHooks);
  return <SettingsScreen trusted={trusted} onForget={forget} />;
}

import { describe, expect, it } from 'vitest';
import { DEVICE_KEY } from '../../src/device';
import { HISTORY_KEY } from '../../src/history';
import type { Storage } from '../../src/storage';
import { TRUSTED_KEY } from '../../src/trusted';
import {
  clearGuestData,
  localDeviceIdentity,
  localTrustedPairs,
} from '../../src/cloud/local';

const memory = (
  init: Record<string, unknown> = {},
): Storage & { map: Map<string, string> } => {
  const map = new Map(
    Object.entries(init).map(([k, v]) => [k, JSON.stringify(v)]),
  );
  return {
    map,
    getString: k => map.get(k),
    set: (k, v) => void map.set(k, v),
    delete: k => void map.delete(k),
    clearAll: () => map.clear(),
  };
};

const V4 = '0b6f1c4e-3d2a-4f5b-8c7d-1e2f3a4b5c6d';
const V1 = '0b6f1c4e-3d2a-1f5b-8c7d-1e2f3a4b5c6d';

describe('localDeviceIdentity', () => {
  it('reads the stored identity with its createdAt', () => {
    const storage = memory({
      [DEVICE_KEY]: {
        uuid: V4,
        label: ' Pixel ',
        platform: 'android',
        createdAt: 5,
      },
    });
    expect(localDeviceIdentity(storage)).toEqual({
      deviceUuid: V4,
      label: 'Pixel',
      platform: 'android',
      createdAt: 5,
    });
  });

  it('is undefined with nothing stored', () => {
    expect(localDeviceIdentity(memory())).toBeUndefined();
  });
});

describe('localTrustedPairs', () => {
  it('maps trusted peers and leaves out ones the cloud cannot store', () => {
    const peer = {
      label: 'PC',
      platform: 'windows',
      pairedAt: 1,
      lastUsedAt: 2,
    };
    const storage = memory({ [TRUSTED_KEY]: { [V4]: peer, [V1]: peer } });
    expect(localTrustedPairs(storage)).toEqual([
      {
        peerUuid: V4,
        peerLabel: 'PC',
        peerPlatform: 'windows',
        pairedAt: 1,
        lastUsedAt: 2,
      },
    ]);
  });
});

describe('clearGuestData', () => {
  it('removes pairs and history but keeps the device identity', () => {
    const storage = memory({
      [DEVICE_KEY]: {},
      [TRUSTED_KEY]: {},
      [HISTORY_KEY]: [],
    });
    clearGuestData(storage);
    expect([...storage.map.keys()]).toEqual([DEVICE_KEY]);
  });
});

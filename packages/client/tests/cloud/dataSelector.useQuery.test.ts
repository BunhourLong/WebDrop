// @vitest-environment jsdom
/**
 * The data selector (src/cloud/dataSelector.useQuery.ts): the fetch
 * functions against an in-memory store, then the React Query hooks.
 */
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  deviceDoc,
  deviceToFirestore,
  pairDoc,
  pairToFirestore,
  transferDoc,
  transferToFirestore,
  userDoc,
  userToFirestore,
  type HistoryRecord,
} from '@webdrop/shared/firestore';
import {
  DEVICE_UUID,
  NOW,
  PEER_UUID,
  TRANSFER_ID,
  fakeAdapter,
  sampleDevice,
  samplePair,
  sampleRecord,
  sampleUser,
} from '@webdrop/shared/firestore/testData';
import {
  CloudContext,
  LIST_DATA_TYPE,
  PAGE_SIZE,
  createDataSelector,
  getOptionTitle,
  useFetchDataSelector,
  useFetchDefaultData,
} from '../../src/cloud/dataSelector.useQuery';
import { createCloud, type Cloud } from '../../src/cloud/index';
import type { AuthUser } from '../../src/cloud/ports';
import type { Storage } from '../../src/storage';
import { FakeAuth, FakeStore } from './fakes';

const ALICE: AuthUser = {
  uid: 'alice',
  email: 'alice@webdrop.test',
  displayName: null,
  photoURL: null,
  isAnonymous: false,
};
const OTHER_DEVICE = '1d2c3b4a-5f6e-4d7c-8b9a-0f1e2d3c4b5a';

let store: FakeStore;
let user: AuthUser | null;
type Log = (message: string, err?: unknown) => void;
let log: ReturnType<typeof vi.fn<Log>>;
const selector = () =>
  createDataSelector({
    store,
    user: () => user,
    localDeviceUuid: () => DEVICE_UUID,
    log,
  });

const uuid = (n: number) =>
  `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const recordAt = (n: number, peerLabel = 'Windows PC'): HistoryRecord => ({
  ...sampleRecord(1),
  id: uuid(n),
  peerLabel,
  startedAt: NOW - 1_000_000 + n * 1000 - 500,
  finishedAt: NOW - 1_000_000 + n * 1000,
});
const putTransfer = (r: HistoryRecord) =>
  store.set(
    transferDoc(ALICE.uid, r.id),
    transferToFirestore(r, fakeAdapter, NOW),
  );

beforeEach(() => {
  store = new FakeStore();
  user = ALICE;
  log = vi.fn<Log>();
});

describe('fetchList', () => {
  it('gives a guest nothing, without a request', async () => {
    user = null;
    const page = await selector().fetchList({
      listType: LIST_DATA_TYPE.TRANSFERS,
    });
    expect(page).toEqual({ results: [], next: null });
    expect(store.calls).toEqual([]);
  });

  it('pages transfers newest first, PAGE_SIZE at a time, with no duplicates', async () => {
    const total = PAGE_SIZE * 2 + 20;
    for (let n = 1; n <= total; n++) await putTransfer(recordAt(n));
    const s = selector();
    const q = { listType: LIST_DATA_TYPE.TRANSFERS } as const;

    const p1 = await s.fetchList(q);
    const p2 = await s.fetchList(q, p1.next);
    const p3 = await s.fetchList(q, p2.next);

    expect([p1, p2, p3].map(p => p.results.length)).toEqual([
      PAGE_SIZE,
      PAGE_SIZE,
      20,
    ]);
    expect(p3.next).toBeNull();
    const ids = [p1, p2, p3].flatMap(p => p.results.map(r => r.id));
    expect(new Set(ids).size).toBe(total);
    expect(p1.results[0].id).toBe(uuid(total));
    expect(p1.results[0].finishedAt).toBe(recordAt(total).finishedAt);
  });

  it('orders by another field, ascending', async () => {
    for (const n of [3, 1, 2]) await putTransfer(recordAt(n));
    const page = await selector().fetchList({
      listType: LIST_DATA_TYPE.TRANSFERS,
      orderByField: 'startedAt',
      orderDirection: 'asc',
    });
    expect(page.results.map(r => r.id)).toEqual([uuid(1), uuid(2), uuid(3)]);
  });

  it('skips and logs a document that does not parse', async () => {
    await putTransfer(recordAt(1));
    store.docs.set(transferDoc(ALICE.uid, uuid(2)), {
      ...store.docs.get(transferDoc(ALICE.uid, uuid(1)))!,
      outcome: 'exploded',
    });
    const page = await selector().fetchList({
      listType: LIST_DATA_TYPE.TRANSFERS,
    });
    expect(page.results.map(r => r.id)).toEqual([uuid(1)]);
    expect(log).toHaveBeenCalledWith(
      `skipping unreadable TRANSFERS ${uuid(2)}`,
      expect.anything(),
    );
  });

  it('filters by searchText on the peer label and file names, ignoring case', async () => {
    await putTransfer(recordAt(1, 'MacBook Air'));
    await putTransfer(recordAt(2, 'Pixel 7'));
    const s = selector();
    const search = (searchText: string) =>
      s
        .fetchList({ listType: LIST_DATA_TYPE.TRANSFERS, searchText })
        .then(p => p.results.map(r => r.id));

    expect(await search('macbook')).toEqual([uuid(1)]);
    expect(await search('PHOTO-0')).toEqual([uuid(2), uuid(1)]);
    expect(await search('  ')).toEqual([uuid(2), uuid(1)]);
    expect(await search('nothing')).toEqual([]);
  });

  it("lists this device's trusted pairs, or another device's by selectedKey", async () => {
    await store.set(
      pairDoc(ALICE.uid, DEVICE_UUID, PEER_UUID),
      pairToFirestore(samplePair(), fakeAdapter),
    );
    const s = selector();

    const mine = await s.fetchList({ listType: LIST_DATA_TYPE.TRUSTED_PAIRS });
    const other = await s.fetchList({
      listType: LIST_DATA_TYPE.TRUSTED_PAIRS,
      selectedKey: OTHER_DEVICE,
    });

    expect(mine.results).toEqual([samplePair()]);
    expect(other.results).toEqual([]);
  });

  it('lists devices', async () => {
    await store.set(
      deviceDoc(ALICE.uid, DEVICE_UUID),
      deviceToFirestore(sampleDevice(), fakeAdapter),
    );
    const page = await selector().fetchList({
      listType: LIST_DATA_TYPE.DEVICES,
    });
    expect(page.results).toEqual([sampleDevice()]);
  });
});

describe('fetchOne', () => {
  beforeEach(async () => {
    await store.set(
      userDoc(ALICE.uid),
      userToFirestore(sampleUser(), fakeAdapter),
    );
    await store.set(
      deviceDoc(ALICE.uid, DEVICE_UUID),
      deviceToFirestore(sampleDevice(), fakeAdapter),
    );
    await store.set(
      pairDoc(ALICE.uid, DEVICE_UUID, PEER_UUID),
      pairToFirestore(samplePair(), fakeAdapter),
    );
    await putTransfer(sampleRecord(2));
    store.calls.length = 0;
  });

  it('reads each type from the cache or the server', async () => {
    const s = selector();
    expect(await s.fetchOne({ listType: LIST_DATA_TYPE.USER })).toEqual(
      sampleUser(),
    );
    expect(await s.fetchOne({ listType: LIST_DATA_TYPE.DEVICES })).toEqual(
      sampleDevice(),
    );
    expect(
      await s.fetchOne({
        listType: LIST_DATA_TYPE.TRUSTED_PAIRS,
        selectedKey: PEER_UUID,
      }),
    ).toEqual(samplePair());
    const transfer = await s.fetchOne({
      listType: LIST_DATA_TYPE.TRANSFERS,
      selectedKey: TRANSFER_ID,
    });
    expect(transfer).toMatchObject({ id: TRANSFER_ID, fileCount: 2 });
    expect(store.calls.every(c => c.startsWith('get (cache or server)'))).toBe(
      true,
    );
  });

  it('returns null for a missing record, a missing key, or a guest', async () => {
    const s = selector();
    expect(
      await s.fetchOne({
        listType: LIST_DATA_TYPE.TRANSFERS,
        selectedKey: uuid(99),
      }),
    ).toBeNull();
    expect(await s.fetchOne({ listType: LIST_DATA_TYPE.TRANSFERS })).toBeNull();
    expect(
      await s.fetchOne({ listType: LIST_DATA_TYPE.TRUSTED_PAIRS }),
    ).toBeNull();
    user = null;
    expect(await s.fetchOne({ listType: LIST_DATA_TYPE.USER })).toBeNull();
  });
});

describe('getOptionTitle', () => {
  it('gives one readable line per type', () => {
    expect(getOptionTitle(LIST_DATA_TYPE.USER, sampleUser())).toBe('Alice');
    expect(getOptionTitle(LIST_DATA_TYPE.DEVICES, sampleDevice())).toBe(
      'Pixel 7 (android)',
    );
    expect(getOptionTitle(LIST_DATA_TYPE.TRUSTED_PAIRS, samplePair())).toBe(
      'Windows PC (windows)',
    );
    expect(getOptionTitle(LIST_DATA_TYPE.TRANSFERS, sampleRecord(1))).toBe(
      'photo-0.jpg to Windows PC',
    );
    expect(
      getOptionTitle(LIST_DATA_TYPE.TRANSFERS, {
        ...sampleRecord(3),
        direction: 'received',
      }),
    ).toBe('3 files from Windows PC');
  });
});

describe('hooks', () => {
  let auth: FakeAuth;
  let cloud: Cloud;

  afterEach(cleanup);

  const memoryStorage = (): Storage => {
    const map = new Map<string, string>();
    return {
      getString: k => map.get(k),
      set: (k, v) => void map.set(k, v),
      delete: k => void map.delete(k),
      clearAll: () => map.clear(),
    };
  };

  const wrapper = ({ children }: { children: ReactNode }) => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    return createElement(
      QueryClientProvider,
      { client },
      createElement(CloudContext.Provider, { value: cloud }, children),
    );
  };

  beforeEach(async () => {
    auth = new FakeAuth();
    cloud = createCloud({
      store,
      auth,
      storage: memoryStorage(),
      isOnline: () => true,
      log: () => {},
    });
    auth.user = { ...ALICE };
    await store.set(
      userDoc('alice'),
      userToFirestore(sampleUser(), fakeAdapter),
    );
    for (let n = 1; n <= PAGE_SIZE + 5; n++) {
      const r = recordAt(n);
      await store.set(
        transferDoc('alice', r.id),
        transferToFirestore(r, fakeAdapter, NOW),
      );
    }
    store.calls.length = 0;
  });

  it('useFetchDataSelector loads a page, then the next one', async () => {
    const { result } = renderHook(
      () => useFetchDataSelector({ listType: LIST_DATA_TYPE.TRANSFERS }),
      { wrapper },
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data!.pages[0].results).toHaveLength(PAGE_SIZE);
    expect(result.current.hasNextPage).toBe(true);

    await act(() => result.current.fetchNextPage());

    await waitFor(() => expect(result.current.data!.pages).toHaveLength(2));
    expect(result.current.data!.pages[1].results).toHaveLength(5);
    expect(result.current.hasNextPage).toBe(false);
  });

  it('useFetchDefaultData loads one record', async () => {
    const { result } = renderHook(
      () => useFetchDefaultData({ listType: LIST_DATA_TYPE.USER }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual(sampleUser());
  });

  it('a guest gets disabled queries and no request', async () => {
    auth.user = null;
    const { result } = renderHook(
      () => useFetchDataSelector({ listType: LIST_DATA_TYPE.TRANSFERS }),
      { wrapper },
    );
    expect(result.current.fetchStatus).toBe('idle');
    expect(result.current.data).toBeUndefined();
    expect(store.calls).toEqual([]);
  });

  it('without Firebase (no cloud) the hooks stay idle', () => {
    const { result } = renderHook(
      () => useFetchDefaultData({ listType: LIST_DATA_TYPE.USER }),
      {
        wrapper: ({ children }: { children: ReactNode }) =>
          createElement(
            QueryClientProvider,
            { client: new QueryClient() },
            children,
          ),
      },
    );
    expect(result.current.fetchStatus).toBe('idle');
  });
});

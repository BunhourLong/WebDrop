// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, test } from 'vitest';
import {
  transferDoc,
  transferToFirestore,
  userDoc,
  userToFirestore,
  type HistoryRecord,
} from '@webdrop/shared/firestore';
import {
  NOW,
  fakeAdapter,
  sampleRecord,
  sampleUser,
} from '@webdrop/shared/firestore/testData';
import type { Storage } from '../storage';
import { LIST_DATA_TYPE, PAGE_SIZE } from './dataSelector';
import {
  CloudContext,
  useFetchDataSelector,
  useFetchDefaultData,
} from './dataSelector.useQuery';
import { FakeAuth, FakeStore } from './fakes';
import { createCloud, type Cloud } from './index';

const uuid = (n: number) =>
  `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const recordAt = (n: number): HistoryRecord => ({
  ...sampleRecord(1),
  id: uuid(n),
  startedAt: NOW - 1_000_000 + n * 1000 - 500,
  finishedAt: NOW - 1_000_000 + n * 1000,
});

const memoryStorage = (): Storage => {
  const map = new Map<string, string>();
  return {
    getString: k => map.get(k),
    set: (k, v) => void map.set(k, v),
    delete: k => void map.delete(k),
    clearAll: () => map.clear(),
  };
};

let store: FakeStore;
let auth: FakeAuth;
let cloud: Cloud;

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
  store = new FakeStore();
  auth = new FakeAuth();
  cloud = createCloud({
    store,
    auth,
    storage: memoryStorage(),
    isOnline: () => true,
    log: () => {},
  });
  auth.user = { uid: 'alice', email: 'alice@webdrop.test' };
  await store.set(userDoc('alice'), userToFirestore(sampleUser(), fakeAdapter));
  for (let n = 1; n <= PAGE_SIZE + 5; n++) {
    const r = recordAt(n);
    await store.set(
      transferDoc('alice', r.id),
      transferToFirestore(r, fakeAdapter, NOW),
    );
  }
  store.calls.length = 0;
});

afterEach(cleanup);

test('useFetchDataSelector loads a page, then the next one', async () => {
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

test('useFetchDefaultData loads one record', async () => {
  const { result } = renderHook(
    () => useFetchDefaultData({ listType: LIST_DATA_TYPE.USER }),
    { wrapper },
  );
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  expect(result.current.data).toEqual(sampleUser());
});

test('a guest gets disabled queries and no request', async () => {
  auth.user = null;
  const { result } = renderHook(
    () => useFetchDataSelector({ listType: LIST_DATA_TYPE.TRANSFERS }),
    { wrapper },
  );
  expect(result.current.fetchStatus).toBe('idle');
  expect(result.current.data).toBeUndefined();
  expect(store.calls).toEqual([]);
});

test('without Firebase (no cloud) the hooks stay idle', () => {
  const { result } = renderHook(
    () => useFetchDefaultData({ listType: LIST_DATA_TYPE.USER }),
    {
      wrapper: ({ children }: { children: ReactNode }) =>
        createElement(QueryClientProvider, { client: new QueryClient() }, children),
    },
  );
  expect(result.current.fetchStatus).toBe('idle');
});

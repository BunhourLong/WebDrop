/**
 * The data selector: reads for screens, one page of a list or one record of
 * the signed-in user's cloud data, and the React Query hooks over them.
 *
 *   useFetchDataSelector  pages of DEVICES, TRUSTED_PAIRS or TRANSFERS
 *   useFetchDefaultData   one USER, device, pair or transfer
 *
 * Each app wraps its root in a `QueryClientProvider` and a
 * `CloudContext.Provider` (its `cloud`, or null without Firebase config).
 *
 * Every document goes through the shared mappers, so screens get the app
 * types (times in epoch ms). A document that doesn't parse is skipped and
 * logged, so one bad record can't break a whole list.
 *
 * The query keys include the signed-in uid, so one user never sees another's
 * cached pages. A guest (or no Firebase) gets disabled queries: no request,
 * no data. After sign-in or sign-out, the screen re-renders to pick up the
 * new uid; call `queryClient.clear()` on sign-out to drop the old pages.
 */
import { createContext, useContext } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import {
  HISTORY_PAGE_SIZE,
  deviceDoc,
  deviceFromFirestore,
  devicesCol,
  pairDoc,
  pairFromFirestore,
  pairsCol,
  transferDoc,
  transferFromFirestore,
  transfersCol,
  userDoc,
  userFromFirestore,
  type DeviceIdentity,
  type DocumentFields,
  type HistoryRecord,
  type TrustedPair,
  type UserAccount,
} from '@webdrop/shared/firestore';
import type { Cloud } from './index';
import type { AuthUser, DocSnapshot, FirestorePort } from './ports';

/** Items per page; within the rules' `limit <= 100`. */
export const PAGE_SIZE = HISTORY_PAGE_SIZE;

export enum LIST_DATA_TYPE {
  /** `users/{uid}`: one record only, not a list. */
  USER = 'USER',
  /** `users/{uid}/devices`. */
  DEVICES = 'DEVICES',
  /** `users/{uid}/devices/{deviceUuid}/pairings`: the devices it paired with. */
  TRUSTED_PAIRS = 'TRUSTED_PAIRS',
  /** `users/{uid}/transfers`. */
  TRANSFERS = 'TRANSFERS',
}

/** What each type returns. */
export type DataItem = {
  [LIST_DATA_TYPE.USER]: UserAccount;
  [LIST_DATA_TYPE.DEVICES]: DeviceIdentity;
  [LIST_DATA_TYPE.TRUSTED_PAIRS]: TrustedPair;
  [LIST_DATA_TYPE.TRANSFERS]: HistoryRecord;
};

/** The types that are lists. */
export type ListType = Exclude<LIST_DATA_TYPE, LIST_DATA_TYPE.USER>;

/**
 * Fields a list can be ordered by. Every one is indexed automatically
 * (`transfers.files` is exempt, so it is not here).
 */
export type OrderField = {
  [LIST_DATA_TYPE.DEVICES]: 'lastSeenAt' | 'createdAt' | 'label';
  [LIST_DATA_TYPE.TRUSTED_PAIRS]: 'lastUsedAt' | 'pairedAt' | 'peerLabel';
  [LIST_DATA_TYPE.TRANSFERS]: 'finishedAt' | 'startedAt' | 'totalBytes';
};

const DEFAULT_ORDER: { [T in ListType]: OrderField[T] } = {
  [LIST_DATA_TYPE.DEVICES]: 'lastSeenAt',
  [LIST_DATA_TYPE.TRUSTED_PAIRS]: 'lastUsedAt',
  [LIST_DATA_TYPE.TRANSFERS]: 'finishedAt',
};

export type IFetchList<T extends ListType = ListType> = {
  listType: T;
  /** TRUSTED_PAIRS: the device whose pairs to list. Default: this device. */
  selectedKey?: string;
  /** Default: the newest-first time field (lastSeenAt, lastUsedAt, finishedAt). */
  orderByField?: OrderField[T];
  /** Default `desc`. */
  orderDirection?: 'asc' | 'desc';
  /**
   * Keeps items whose text (labels, file names) contains it, ignoring case.
   * Firestore has no text search, so this filters each fetched page: a page
   * can come back with fewer than PAGE_SIZE items while more pages remain.
   */
  searchText?: string | null;
};

export type IFetchDefault<T extends LIST_DATA_TYPE = LIST_DATA_TYPE> = {
  listType: T;
  /**
   * DEVICES: a device UUID (default: this device). TRUSTED_PAIRS: the peer
   * UUID. TRANSFERS: the transfer id. USER: unused.
   */
  selectedKey?: string;
  /** TRUSTED_PAIRS: the device the pair is under. Default: this device. */
  deviceUuid?: string;
};

/**
 * One page. `next` is the cursor for the following page (the last item's
 * order-by value, as stored), or null on the last page.
 */
export type DataPage<T> = { results: T[]; next: unknown | null };

export type DataSelector = {
  fetchList<T extends ListType>(
    query: IFetchList<T>,
    pageParam?: unknown,
  ): Promise<DataPage<DataItem[T]>>;
  fetchOne<T extends LIST_DATA_TYPE>(
    query: IFetchDefault<T>,
  ): Promise<DataItem[T] | null>;
};

export type DataSelectorOptions = {
  store: FirestorePort;
  /** The signed-in user, or null for a guest (who gets nothing). */
  user: () => AuthUser | null;
  /** This install's device UUID, the default device for pairs. */
  localDeviceUuid: () => string | undefined;
  log?: (message: string, err?: unknown) => void;
};

/** Text that `searchText` matches against. */
function searchableText(listType: LIST_DATA_TYPE, item: unknown): string {
  switch (listType) {
    case LIST_DATA_TYPE.DEVICES:
      return (item as DeviceIdentity).label;
    case LIST_DATA_TYPE.TRUSTED_PAIRS:
      return (item as TrustedPair).peerLabel;
    case LIST_DATA_TYPE.TRANSFERS: {
      const t = item as HistoryRecord;
      return [t.peerLabel, ...t.files.map(f => f.name)].join('\n');
    }
    default:
      return '';
  }
}

export function createDataSelector({
  store,
  user,
  localDeviceUuid,
  log = () => {},
}: DataSelectorOptions): DataSelector {
  const ts = store.ts;

  /** Maps one document with the shared mapper for `listType`; throws if invalid. */
  const parse = (
    listType: LIST_DATA_TYPE,
    id: string,
    data: DocumentFields,
  ): DataItem[LIST_DATA_TYPE] => {
    switch (listType) {
      case LIST_DATA_TYPE.USER:
        return userFromFirestore(id, data, ts);
      case LIST_DATA_TYPE.DEVICES:
        return deviceFromFirestore(id, data, ts);
      case LIST_DATA_TYPE.TRUSTED_PAIRS:
        return pairFromFirestore(id, data, ts);
      case LIST_DATA_TYPE.TRANSFERS:
        return transferFromFirestore(id, data, ts);
    }
  };

  const tryParse = (listType: LIST_DATA_TYPE, snap: DocSnapshot) => {
    try {
      return [parse(listType, snap.id, snap.data)];
    } catch (err) {
      log(`skipping unreadable ${listType} ${snap.id}`, err);
      return [];
    }
  };

  const listPath = (uid: string, q: IFetchList): string | undefined => {
    switch (q.listType) {
      case LIST_DATA_TYPE.DEVICES:
        return devicesCol(uid);
      case LIST_DATA_TYPE.TRUSTED_PAIRS: {
        const device = q.selectedKey ?? localDeviceUuid();
        return device ? pairsCol(uid, device) : undefined;
      }
      case LIST_DATA_TYPE.TRANSFERS:
        return transfersCol(uid);
    }
  };

  const docPath = (uid: string, q: IFetchDefault): string | undefined => {
    switch (q.listType) {
      case LIST_DATA_TYPE.USER:
        return userDoc(uid);
      case LIST_DATA_TYPE.DEVICES: {
        const device = q.selectedKey ?? localDeviceUuid();
        return device ? deviceDoc(uid, device) : undefined;
      }
      case LIST_DATA_TYPE.TRUSTED_PAIRS: {
        const device = q.deviceUuid ?? localDeviceUuid();
        return device && q.selectedKey
          ? pairDoc(uid, device, q.selectedKey)
          : undefined;
      }
      case LIST_DATA_TYPE.TRANSFERS:
        return q.selectedKey ? transferDoc(uid, q.selectedKey) : undefined;
    }
  };

  return {
    async fetchList<T extends ListType>(
      q: IFetchList<T>,
      pageParam?: unknown,
    ): Promise<DataPage<DataItem[T]>> {
      const u = user();
      const path = u && listPath(u.uid, q);
      if (!path) return { results: [], next: null };

      const field: string = q.orderByField ?? DEFAULT_ORDER[q.listType];
      const page = await store.query(path, {
        orderBy: { field, direction: q.orderDirection ?? 'desc' },
        startAfter: pageParam ?? undefined,
        limit: PAGE_SIZE,
      });
      // `next` is decided on the raw page, before skipping or searching.
      const next =
        page.length >= PAGE_SIZE ? page[page.length - 1].data[field] : null;

      const search = q.searchText?.trim().toLowerCase();
      const results = page
        .flatMap(snap => tryParse(q.listType, snap))
        .filter(
          item =>
            !search ||
            searchableText(q.listType, item).toLowerCase().includes(search),
        ) as DataItem[T][];
      return { results, next: next ?? null };
    },

    async fetchOne<T extends LIST_DATA_TYPE>(
      q: IFetchDefault<T>,
    ): Promise<DataItem[T] | null> {
      const u = user();
      const path = u && docPath(u.uid, q);
      if (!path) return null;
      const snap = await store.get(path);
      if (!snap) return null;
      const [item] = tryParse(q.listType, snap);
      return (item as DataItem[T] | undefined) ?? null;
    },
  };
}

/** A one-line title for an item, e.g. for a picker or a list row. */
export function getOptionTitle<T extends LIST_DATA_TYPE>(
  listType: T,
  item: DataItem[T],
): string {
  switch (listType) {
    case LIST_DATA_TYPE.USER: {
      const u = item as UserAccount;
      return u.displayName || u.email || 'Guest';
    }
    case LIST_DATA_TYPE.DEVICES: {
      const d = item as DeviceIdentity;
      return `${d.label} (${d.platform})`;
    }
    case LIST_DATA_TYPE.TRUSTED_PAIRS: {
      const p = item as TrustedPair;
      return `${p.peerLabel} (${p.peerPlatform})`;
    }
    case LIST_DATA_TYPE.TRANSFERS: {
      const t = item as HistoryRecord;
      const files =
        t.fileCount === 1 ? t.files[0].name : `${t.fileCount} files`;
      const verb = t.direction === 'sent' ? 'to' : 'from';
      return `${files} ${verb} ${t.peerLabel}`;
    }
    default:
      return '';
  }
}

// --- React Query hooks ------------------------------------------------

export const CloudContext = createContext<Cloud | null>(null);

/** The app's cloud layer, or null when Firebase isn't configured. */
export const useCloud = () => useContext(CloudContext);

/** Pages of a list, newest first by default; `fetchNextPage()` loads more. */
export function useFetchDataSelector<T extends ListType>(
  query: IFetchList<T>,
  enabled = true,
) {
  const cloud = useCloud();
  const uid = cloud?.session.currentSession()?.uid ?? null;
  return useInfiniteQuery({
    queryKey: [
      'useFetchDataSelector',
      uid,
      query.listType,
      query.selectedKey ?? null,
      query.orderByField ?? null,
      query.orderDirection ?? 'desc',
      query.searchText?.trim() || null,
    ],
    queryFn: ({ pageParam }): Promise<DataPage<DataItem[T]>> =>
      cloud!.selector.fetchList(query, pageParam),
    enabled: enabled && Boolean(cloud && uid),
    initialPageParam: undefined as unknown,
    getNextPageParam: lastPage => lastPage.next ?? undefined,
  });
}

/** One record (the user, a device, a pair or a transfer), or null. */
export function useFetchDefaultData<T extends LIST_DATA_TYPE>(
  query: IFetchDefault<T>,
  enabled = true,
) {
  const cloud = useCloud();
  const uid = cloud?.session.currentSession()?.uid ?? null;
  return useQuery({
    queryKey: [
      'useFetchDefaultData',
      uid,
      query.listType,
      query.selectedKey ?? null,
      query.deviceUuid ?? null,
    ],
    queryFn: (): Promise<DataItem[T] | null> => cloud!.selector.fetchOne(query),
    enabled: enabled && Boolean(cloud && uid),
  });
}

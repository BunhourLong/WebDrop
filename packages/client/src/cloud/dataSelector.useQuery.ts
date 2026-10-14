/**
 * React Query hooks over the data selector, for both apps. Each app wraps
 * its root in a `QueryClientProvider` and a `CloudContext.Provider` (its
 * `cloud`, or null without Firebase config).
 *
 * The query keys include the signed-in uid, so one user never sees another's
 * cached pages. A guest (or no Firebase) gets disabled queries: no request,
 * no data. After sign-in or sign-out, the screen re-renders to pick up the
 * new uid; call `queryClient.clear()` on sign-out to drop the old pages.
 */
import { createContext, useContext } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import {
  type DataItem,
  type DataPage,
  type IFetchDefault,
  type IFetchList,
  type LIST_DATA_TYPE,
  type ListType,
} from './dataSelector';
import type { Cloud } from './index';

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

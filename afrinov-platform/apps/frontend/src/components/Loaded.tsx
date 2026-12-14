import type { ReactNode } from 'react';
import type { UseApiResult } from '../hooks/useApi';
import { ErrorState } from './EmptyState';
import { Skeleton } from './Skeleton';
import { StaleDataNotice } from './StaleDataNotice';

/**
 * The loading, error and stale states of something fetched, and its content once
 * there is data. Give `path` when it changes while on screen: data fetched for
 * another path is then never shown as this one's.
 */
export function Loaded<T>({ from, path, children }: { from: UseApiResult<T>; path?: string; children: (data: T) => ReactNode }) {
  const data = path === undefined || from.dataPath === path ? from.data : null;
  return (
    <>
      {from.error && !from.stale && !from.loading && <ErrorState error={from.error} onRetry={from.reload} />}
      {from.stale && <StaleDataNotice error={from.error} onRetry={from.reload} />}
      {from.loading && (!data || (from.error && !from.stale)) && <Skeleton h={160} />}
      {data && (!from.error || from.stale) && children(data)}
    </>
  );
}

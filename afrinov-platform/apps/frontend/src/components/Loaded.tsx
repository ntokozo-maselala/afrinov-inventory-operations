import type { ReactNode } from 'react';
import type { UseApiResult } from '../hooks/useApi';
import { ErrorState } from './EmptyState';
import { Skeleton } from './Skeleton';
import { StaleDataNotice } from './StaleDataNotice';

/** The loading, error and stale states of something fetched; its content once there is data. */
export function Loaded<T>({ from, children }: { from: UseApiResult<T>; children: (data: T) => ReactNode }) {
  return (
    <>
      {from.error && !from.stale && <ErrorState error={from.error} onRetry={from.reload} />}
      {from.stale && <StaleDataNotice error={from.error} onRetry={from.reload} />}
      {from.loading && !from.data && <Skeleton h={160} />}
      {from.data && (!from.error || from.stale) && children(from.data)}
    </>
  );
}

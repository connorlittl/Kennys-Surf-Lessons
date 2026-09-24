/**
 * Load-with-states hook. Every list screen needs loading / error / data and a
 * refresh, and writing that four times invites four subtly different versions.
 */
import { useCallback, useEffect, useState } from 'react';
import { ApiError } from '@/api/client';

export interface AsyncState<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  refreshing: boolean;
  reload: () => Promise<void>;
  refresh: () => Promise<void>;
  setData: (updater: (prev: T | null) => T | null) => void;
}

export function useAsync<T>(fn: () => Promise<T>, deps: unknown[] = []): AsyncState<T> {
  const [data, setDataRaw] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useCallback(fn, deps);

  const load = useCallback(async (isRefresh: boolean) => {
    isRefresh ? setRefreshing(true) : setLoading(true);
    try {
      // Deliberately does NOT clear `data` first: a pull-to-refresh that blanks
      // the list and then repaints it reads as a crash, not a refresh.
      const result = await run();
      setDataRaw(result);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong.');
    } finally {
      isRefresh ? setRefreshing(false) : setLoading(false);
    }
  }, [run]);

  useEffect(() => { void load(false); }, [load]);

  const setData = useCallback((updater: (prev: T | null) => T | null) => {
    setDataRaw((prev) => updater(prev));
  }, []);

  return {
    data, error, loading, refreshing,
    reload: () => load(false),
    refresh: () => load(true),
    setData,
  };
}

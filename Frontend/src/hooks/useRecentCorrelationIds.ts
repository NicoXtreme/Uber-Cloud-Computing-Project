import { useCallback, useEffect, useState } from 'react';

const KEY = 'recentCorrelationIds';
const MAX = 20;

function readFromStorage(): string[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((v): v is string => typeof v === 'string');
  } catch {
    return [];
  }
}

function writeToStorage(next: string[]) {
  localStorage.setItem(KEY, JSON.stringify(next.slice(0, MAX)));
}

export function useRecentCorrelationIds() {
  const [ids, setIds] = useState<string[]>(() => readFromStorage());

  useEffect(() => {
    // why: keep tabs in sync so the rider pushing a cid shows up in the driver tab's filter.
    function onStorage(event: StorageEvent) {
      if (event.key === KEY) setIds(readFromStorage());
    }
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const push = useCallback((cid: string) => {
    if (!cid) return;
    setIds((prev) => {
      if (prev[0] === cid) return prev;
      const next = [cid, ...prev.filter((v) => v !== cid)].slice(0, MAX);
      writeToStorage(next);
      return next;
    });
  }, []);

  const clear = useCallback(() => {
    writeToStorage([]);
    setIds([]);
  }, []);

  return { ids, push, clear };
}

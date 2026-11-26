import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type PropsWithChildren,
} from 'react';
import type { ResolvedLocation } from '@horizon/shared';
import { apiGet, ApiError } from '../lib/api.js';

const LS_LOC_KEY = 'horizon.location';

const DEFAULT: ResolvedLocation = {
  lat: 13.7563,
  lon: 100.5018,
  label: 'Bangkok, Thailand (default)',
  source: 'default',
};

function loadSavedLocation(): ResolvedLocation | null {
  try {
    if (typeof window === 'undefined') return null;
    const raw = window.localStorage.getItem(LS_LOC_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ResolvedLocation>;
    if (
      typeof parsed.lat === 'number' &&
      typeof parsed.lon === 'number' &&
      Number.isFinite(parsed.lat) &&
      Number.isFinite(parsed.lon)
    ) {
      return {
        lat: parsed.lat,
        lon: parsed.lon,
        ...(typeof parsed.label === 'string' && { label: parsed.label }),
        source: parsed.source === 'manual' ? 'manual' : 'default',
      };
    }
  } catch {
    /* ignore corrupt storage */
  }
  return null;
}

function persistLocation(loc: ResolvedLocation): void {
  try {
    window.localStorage.setItem(LS_LOC_KEY, JSON.stringify(loc));
  } catch {
    /* ignore */
  }
}

interface LocationCtx {
  location: ResolvedLocation;
  setManualCity: (query: string) => Promise<boolean>;
  setCoordinates: (lat: number, lon: number, label?: string) => void;
  requestBrowserLocation: () => void;
  /** True while a manual search or reverse geocode is in flight. */
  loading: boolean;
  /** Last error from a manual lookup; null if none. */
  error: string | null;
  clearError: () => void;
}

const Ctx = createContext<LocationCtx | null>(null);

export function LocationProvider({ children }: PropsWithChildren): JSX.Element {
  const [location, setLocation] = useState<ResolvedLocation>(() => loadSavedLocation() ?? DEFAULT);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Fire-and-forget geolocation on mount ONLY if user hasn't explicitly saved a manual city.
  useEffect(() => {
    if (loadSavedLocation()?.source === 'manual') return;
    if (typeof navigator === 'undefined' || !navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude, longitude } = pos.coords;
        setLocation({ lat: latitude, lon: longitude, source: 'browser' });
        apiGet<ResolvedLocation>(`/geocode/reverse?lat=${latitude}&lon=${longitude}`)
          .then((loc) => setLocation({ ...loc, source: 'browser' }))
          .catch(() => {
            /* keep coordinate-only location on reverse-geocode failure */
          });
      },
      () => {
        /* permission denied / unavailable — keep default */
      },
      { timeout: 5000, maximumAge: 600_000 },
    );
  }, []);

  const setManualCity = useCallback(async (query: string): Promise<boolean> => {
    if (!query.trim()) return false;
    setLoading(true);
    setError(null);
    try {
      const loc = await apiGet<ResolvedLocation>(`/geocode?q=${encodeURIComponent(query.trim())}`);
      const next: ResolvedLocation = { ...loc, source: 'manual' };
      setLocation(next);
      persistLocation(next);
      return true;
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'lookup failed';
      setError(msg);
      return false;
    } finally {
      setLoading(false);
    }
  }, []);

  const setCoordinates = useCallback((lat: number, lon: number, label?: string) => {
    setError(null);
    const next: ResolvedLocation = {
      lat,
      lon,
      ...(label !== undefined && { label }),
      source: 'manual',
    };
    setLocation(next);
    persistLocation(next);
    if (!label) {
      apiGet<ResolvedLocation>(`/geocode/reverse?lat=${lat}&lon=${lon}`)
        .then((loc) => {
          const resolved: ResolvedLocation = { ...loc, source: 'manual' };
          setLocation(resolved);
          persistLocation(resolved);
        })
        .catch(() => undefined);
    }
  }, []);

  const requestBrowserLocation = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setError('Geolocation unavailable in this browser');
      return;
    }
    setLoading(true);
    setError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude, longitude } = pos.coords;
        setLocation({ lat: latitude, lon: longitude, source: 'browser' });
        apiGet<ResolvedLocation>(`/geocode/reverse?lat=${latitude}&lon=${longitude}`)
          .then((loc) => {
            const resolved: ResolvedLocation = { ...loc, source: 'browser' };
            setLocation(resolved);
            try {
              window.localStorage.removeItem(LS_LOC_KEY);
            } catch {
              /* ignore */
            }
          })
          .catch(() => undefined)
          .finally(() => setLoading(false));
      },
      (e) => {
        setError(e.message);
        setLoading(false);
      },
      { timeout: 8000 },
    );
  }, []);

  const clearError = useCallback(() => setError(null), []);

  const value = useMemo<LocationCtx>(
    () => ({
      location,
      setManualCity,
      setCoordinates,
      requestBrowserLocation,
      loading,
      error,
      clearError,
    }),
    [location, setManualCity, setCoordinates, requestBrowserLocation, loading, error, clearError],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useLocation(): LocationCtx {
  const v = useContext(Ctx);
  if (!v) throw new Error('useLocation must be used within LocationProvider');
  return v;
}

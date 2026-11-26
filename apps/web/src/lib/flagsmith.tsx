import flagsmith from '@flagsmith/flagsmith';
import { FlagsmithProvider } from '@flagsmith/flagsmith/react';
import { FLUSH_HOOK, type EventName, type RuntimeConfig } from '@splitlab/experiment';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api } from './api';
import type { VisitorIdentity } from './identity';

// ---------------------------------------------------------------- runtime config

type ConfigState =
  | { status: 'loading' }
  | { status: 'ready'; config: RuntimeConfig }
  | { status: 'error'; message: string };

const ConfigContext = createContext<ConfigState>({ status: 'loading' });

export function ConfigProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<ConfigState>({ status: 'loading' });
  useEffect(() => {
    let alive = true;
    api
      .config()
      .then((config) => alive && setState({ status: 'ready', config }))
      .catch((e: Error) => alive && setState({ status: 'error', message: e.message }));
    return () => {
      alive = false;
    };
  }, []);
  return <ConfigContext.Provider value={state}>{children}</ConfigContext.Provider>;
}

export const useRuntimeConfig = () => useContext(ConfigContext);

// ---------------------------------------------------------------- event tracking

export interface Tracker {
  /** True when events reach Flagsmith (SDK initialised with enableEvents). */
  live: boolean;
  track: (event: EventName, opts?: { value?: number; metadata?: Record<string, unknown> }) => void;
  flush: () => Promise<void>;
}

const noopTracker: Tracker = { live: false, track: () => {}, flush: async () => {} };
const TrackerContext = createContext<Tracker>(noopTracker);
export const useTracker = () => useContext(TrackerContext);

// ---------------------------------------------------------------- Flagsmith boundary

export type FlagsmithMode = 'live' | 'unconfigured' | 'config-error';

const ModeContext = createContext<{ mode: FlagsmithMode; reason?: string }>({ mode: 'unconfigured' });
export const useFlagsmithMode = () => useContext(ModeContext);

/**
 * Mounts the Flagsmith SDK for the current visitor. Everything below can call `useExperiment` only when
 * mode === 'live'; otherwise the app renders the control experience and sends no events.
 */
export function FlagsmithBoundary({ identity, children }: { identity: VisitorIdentity; children: ReactNode }) {
  const cfg = useRuntimeConfig();

  const options = useMemo(() => {
    if (cfg.status !== 'ready' || !cfg.config.configured) return null;
    const fs = cfg.config.flagsmith;
    const environmentID =
      identity.source === 'swarm' && fs.swarmEnvironmentKey ? fs.swarmEnvironmentKey : fs.environmentKey;
    if (!environmentID) return null;
    return {
      environmentID,
      api: fs.apiUrl,
      identity: identity.id,
      traits: identity.traits,
      cacheFlags: false,
      enableEvents: true,
      ...(fs.eventsUrl ? { eventProcessorConfig: { eventsApiUrl: fs.eventsUrl } } : {}),
      onError: (err: Error) => console.warn('[splitlab] Flagsmith error:', err?.message ?? err),
    };
  }, [cfg, identity]);

  const tracker = useMemo<Tracker>(() => {
    if (!options) return noopTracker;
    return {
      live: true,
      track: (event, opts) => {
        try {
          flagsmith.trackEvent(event, { value: opts?.value, metadata: opts?.metadata });
        } catch (e) {
          console.warn('[splitlab] trackEvent failed', e);
        }
      },
      flush: async () => {
        try {
          await flagsmith.flushEvents();
        } catch {
          /* SDK logs and retries; never block the UI on it */
        }
      },
    };
  }, [options]);

  // Buffered events go out every 10 s; flush when the page is hidden or unloaded so nothing is dropped.
  useEffect(() => {
    if (!options) return;
    const flush = () => void tracker.flush();
    const onVisibility = () => document.visibilityState === 'hidden' && flush();
    (window as unknown as Record<string, unknown>)[FLUSH_HOOK] = () => tracker.flush();
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [options, tracker]);

  if (cfg.status === 'loading') return null;

  const mode: { mode: FlagsmithMode; reason?: string } =
    cfg.status === 'error'
      ? { mode: 'config-error', reason: cfg.message }
      : options
        ? { mode: 'live' }
        : { mode: 'unconfigured', reason: 'Flagsmith environment key is not configured on the server.' };

  if (!options) {
    return (
      <ModeContext.Provider value={mode}>
        <TrackerContext.Provider value={noopTracker}>{children}</TrackerContext.Provider>
      </ModeContext.Provider>
    );
  }

  return (
    <FlagsmithProvider flagsmith={flagsmith} options={options}>
      <ModeContext.Provider value={mode}>
        <TrackerContext.Provider value={tracker}>{children}</TrackerContext.Provider>
      </ModeContext.Provider>
    </FlagsmithProvider>
  );
}

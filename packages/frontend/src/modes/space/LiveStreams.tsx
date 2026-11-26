/**
 * Multi-source live-stream panel with honest status badge propagation.
 * Shows LIVE only when the selected channel has an actively streaming broadcast,
 * otherwise cleanly switches the badge to SNAPSHOT (standby/offline).
 */

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ApiOk, FeedStatus } from '@horizon/shared';
import { apiGetWithStatus } from '../../lib/api.js';
import { StatusBadge } from '../../components/common/StatusBadge.js';
import { Skeleton } from '../../components/common/Skeleton.js';

interface LiveSource {
  id: string;
  label: string;
  blurb: string;
  channelId: string;
}

interface LiveLookup {
  videoId: string | null;
  isLive: boolean;
}

const REGISTRY: LiveSource[] = [
  {
    id: 'nasa',
    label: 'NASA',
    blurb: 'NASA YouTube channel. Briefings, launches, downlink, NASA TV simulcast.',
    channelId: 'UCLA_DiR1FfKNvjuUpBHmylQ',
  },
  {
    id: 'space24',
    label: 'Earth from ISS · 24/7',
    blurb: 'Continuous Earth-from-orbit downlink re-broadcast.',
    channelId: 'UCakgsBvxbB2Q-czllhKQGUw',
  },
  {
    id: 'nsf',
    label: 'NSF',
    blurb: 'NASASpaceflight (NSF). Pad cameras, launch coverage, range commentary.',
    channelId: 'UCSUu1lih2RifWkKtDOJdsBA',
  },
  {
    id: 'spacex',
    label: 'SpaceX',
    blurb: 'SpaceX official. Live during Falcon / Starship campaigns.',
    channelId: 'UCtI0Hodo5o5dUb67FeUjDeA',
  },
  {
    id: 'esa',
    label: 'ESA',
    blurb: 'European Space Agency. Ariane / Vega launches, ESA Web TV simulcast.',
    channelId: 'UCIBaDdAbGlFDeS33shmlD0A',
  },
  {
    id: 'everyday',
    label: 'Everyday Astronaut',
    blurb: 'Tim Dodd. Launch streams with engineering commentary.',
    channelId: 'UC6uKrU_WqJ1R2HMTY3LIx5Q',
  },
  {
    id: 'spaceflight',
    label: 'Spaceflight Now',
    blurb: 'Independent launch coverage and pad cameras.',
    channelId: 'UCxv3Tzbck5sx7BLfMc7s0wA',
  },
];

function channelUrl(cid: string): string {
  return `https://www.youtube.com/channel/${cid}/live`;
}

export function LiveStreams(): JSX.Element {
  const [activeId, setActiveId] = useState<string>(REGISTRY[0]!.id);
  const active = (REGISTRY.find((r) => r.id === activeId) ?? REGISTRY[0])!;

  const { data: result, isLoading, isError, refetch } = useQuery<ApiOk<LiveLookup>>({
    queryKey: ['ytlive', active.channelId],
    queryFn: async () => {
      const r = await apiGetWithStatus<LiveLookup>(`/live/youtube/${active.channelId}`);
      if (!r.ok) throw new Error(r.error);
      return r;
    },
    staleTime: 60_000,
    refetchInterval: 60_000,
  });

  const data = result?.data;
  const badgeStatus: FeedStatus = data?.isLive ? 'LIVE' : 'SNAPSHOT';

  return (
    <section className="rounded-lg border border-mission-edge bg-mission-panel/60 p-4">
      <header className="mb-3 flex items-center justify-between">
        <h2 className="font-mono text-xs uppercase tracking-widest text-slate-200">
          Live downlink · multi-source
        </h2>
        <StatusBadge status={badgeStatus} ageMs={result?.ageMs} />
      </header>

      <div className="mb-2 flex flex-wrap gap-1">
        {REGISTRY.map((r) => (
          <button
            key={r.id}
            type="button"
            onClick={() => setActiveId(r.id)}
            aria-pressed={r.id === activeId}
            className={`rounded-full border px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider ${
              r.id === activeId
                ? 'border-mission-accent bg-mission-accent/15 text-mission-accent'
                : 'border-mission-edge text-slate-400 hover:bg-mission-edge/40'
            }`}
          >
            {r.label}
          </button>
        ))}
      </div>

      {isLoading ? (
        <div className="aspect-video w-full rounded border border-mission-edge bg-mission-bg/40 p-3">
          <Skeleton rows={4} />
        </div>
      ) : isError || !data ? (
        <div className="aspect-video w-full rounded border border-mission-edge bg-mission-bg/40 p-4 text-xs text-slate-300">
          <div className="font-mono text-[10px] uppercase tracking-wider text-slate-400">
            {active.label} · lookup failed
          </div>
          <p className="mt-2">
            Couldn&apos;t reach the live-detect endpoint. Try again, or open the channel directly.
          </p>
          <div className="mt-3 flex items-center gap-2">
            <button
              type="button"
              onClick={() => void refetch()}
              className="rounded border border-mission-edge px-2 py-1 text-xs hover:bg-mission-edge"
            >
              retry
            </button>
            <a
              href={channelUrl(active.channelId)}
              target="_blank"
              rel="noopener noreferrer"
              className="text-mission-accent underline"
            >
              open on YouTube ↗
            </a>
          </div>
        </div>
      ) : !data.videoId ? (
        <div className="aspect-video w-full rounded border border-mission-edge bg-mission-bg/40 p-4 text-xs text-slate-300">
          <div className="font-mono text-[10px] uppercase tracking-wider text-slate-400">
            {active.label} · standby (not live right now)
          </div>
          <p className="mt-2">
            This channel has no active live broadcast right now. Switch tabs to check NASA, NSF, or Earth-from-ISS.
          </p>
          <div className="mt-3">
            <a
              href={channelUrl(active.channelId)}
              target="_blank"
              rel="noopener noreferrer"
              className="text-mission-accent underline"
            >
              open channel on YouTube ↗
            </a>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <div className="aspect-video w-full overflow-hidden rounded border border-mission-edge">
            <iframe
              key={data.videoId}
              title={`${active.label} live`}
              src={`https://www.youtube.com/embed/${data.videoId}?autoplay=1&mute=1`}
              allow="autoplay; encrypted-media; picture-in-picture"
              allowFullScreen
              referrerPolicy="origin"
              className="h-full w-full"
            />
          </div>
          <div className="flex items-start justify-between gap-2 text-[10px] text-slate-400">
            <span>{active.blurb}</span>
            <a
              href={`https://www.youtube.com/watch?v=${data.videoId}`}
              target="_blank"
              rel="noopener noreferrer"
              className="shrink-0 text-mission-accent underline"
            >
              watch on YouTube ↗
            </a>
          </div>
        </div>
      )}
    </section>
  );
}

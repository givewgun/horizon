/**
 * Multi-source SPACE live downlink panel with strict live verification and
 * multi-stream sub-feed switching (e.g. NASA's 2 ISS views, NSF's Space Coast /
 * McGregor / Starbase, LabPadre's Starbase Multiplex & Cape Cam).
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
  /** YouTube channel ID (UC...) or @handle resolved strictly server-side. */
  channelId: string;
}

interface SubStream {
  videoId: string;
  title: string;
}

interface LiveLookup {
  videoId: string | null;
  title?: string;
  isLive: boolean;
  streams?: SubStream[];
}

const REGISTRY: LiveSource[] = [
  {
    id: 'nasa',
    label: 'NASA · ISS HD',
    blurb: 'NASA live HD Earth views from the International Space Station & mission briefings.',
    channelId: 'UCLA_DiR1FfKNvjuUpBHmylQ',
  },
  {
    id: 'nsf',
    label: 'NSF · 24/7 Pads',
    blurb: 'NASASpaceflight 24/7 Space Coast, Starbase & McGregor Raptor engine test cams.',
    channelId: 'UCSUu1lih2RifWkKtDOJdsBA',
  },
  {
    id: 'labpadre',
    label: 'LabPadre · Starbase',
    blurb: '24/7 Starbase Multiplex, Sapphire Cam & Kennedy Space Center live views.',
    channelId: '@LabPadre',
  },
  {
    id: 'spacex',
    label: 'SpaceX',
    blurb: 'SpaceX official. Live during Falcon 9, Falcon Heavy & Starship campaigns.',
    channelId: 'UCtI0Hodo5o5dUb67FeUjDeA',
  },
  {
    id: 'esa',
    label: 'ESA',
    blurb: 'European Space Agency. Ariane / Vega launches & ESA Web TV broadcasts.',
    channelId: 'UCIBaDdAbGlFDeS33shmlD0A',
  },
  {
    id: 'everyday',
    label: 'Everyday Astronaut',
    blurb: 'Tim Dodd. Live launch streams with rocket engineering commentary.',
    channelId: 'UC6uKrU_WqJ1R2HMTY3LIx5Q',
  },
];

function channelUrl(cid: string): string {
  return cid.startsWith('@')
    ? `https://www.youtube.com/${cid}/streams`
    : `https://www.youtube.com/channel/${cid}/streams`;
}

export function LiveStreams(): JSX.Element {
  const [activeId, setActiveId] = useState<string>(REGISTRY[0]!.id);
  const [subStreamIdx, setSubStreamIdx] = useState<number>(0);
  const active = (REGISTRY.find((r) => r.id === activeId) ?? REGISTRY[0])!;

  const { data: result, isLoading, isError, refetch } = useQuery<ApiOk<LiveLookup>>({
    queryKey: ['ytlive', active.channelId],
    queryFn: async () => {
      const r = await apiGetWithStatus<LiveLookup>(`/live/youtube/${encodeURIComponent(active.channelId)}`);
      if (!r.ok) throw new Error(r.error);
      return r;
    },
    staleTime: 60_000,
    refetchInterval: 60_000,
  });

  const data = result?.data;
  const subStreams = data?.streams ?? (data?.videoId ? [{ videoId: data.videoId, title: data.title ?? active.label }] : []);
  const currentStream = subStreams[subStreamIdx] ?? subStreams[0] ?? null;
  const badgeStatus: FeedStatus = data?.isLive && currentStream ? 'LIVE' : 'SNAPSHOT';

  return (
    <section className="rounded-xl border border-mission-edge bg-mission-panel/70 p-4 shadow-lg">
      <header className="mb-3 flex items-center justify-between gap-2">
        <h2 className="font-mono text-xs font-semibold uppercase tracking-widest text-slate-100">
          Live Downlink · Verified Streams
        </h2>
        <StatusBadge status={badgeStatus} ageMs={result?.ageMs} />
      </header>

      <div className="mb-2.5 flex flex-wrap gap-1">
        {REGISTRY.map((r) => (
          <button
            key={r.id}
            type="button"
            onClick={() => {
              setActiveId(r.id);
              setSubStreamIdx(0);
            }}
            aria-pressed={r.id === activeId}
            className={`rounded-full border px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-wider ${
              r.id === activeId
                ? 'border-mission-accent bg-mission-accent/15 text-mission-accent'
                : 'border-mission-edge text-slate-400 hover:bg-mission-edge/40'
            }`}
          >
            {r.label}
          </button>
        ))}
      </div>

      {/* Sub-stream switcher when a channel has multiple active 24/7 cameras */}
      {subStreams.length > 1 ? (
        <div className="mb-2.5 flex flex-wrap gap-1 font-mono text-[10px]">
          {subStreams.slice(0, 5).map((st, idx) => (
            <button
              key={st.videoId}
              type="button"
              onClick={() => setSubStreamIdx(idx)}
              aria-pressed={idx === subStreamIdx}
              className={`rounded border px-2 py-0.5 ${
                idx === subStreamIdx
                  ? 'border-mission-live/60 bg-mission-live/15 text-mission-live'
                  : 'border-mission-edge bg-mission-bg/50 text-slate-400 hover:text-slate-200'
              }`}
            >
              Feed {idx + 1}: {st.title.slice(0, 32)}
              {st.title.length > 32 ? '…' : ''}
            </button>
          ))}
        </div>
      ) : null}

      {isLoading ? (
        <div className="aspect-video w-full rounded-lg border border-mission-edge bg-mission-bg/40 p-3">
          <Skeleton rows={4} />
        </div>
      ) : isError || !data ? (
        <div className="aspect-video w-full rounded-lg border border-mission-edge bg-mission-bg/40 p-4 text-xs text-slate-300">
          <div className="font-mono text-[10px] uppercase tracking-wider text-slate-400">
            {active.label} · lookup failed
          </div>
          <p className="mt-2">
            Couldn&apos;t verify active live broadcasts right now. Try again, or open the channel directly.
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
      ) : !currentStream ? (
        <div className="flex aspect-video w-full flex-col justify-center rounded-lg border border-mission-edge bg-mission-bg/50 p-5 text-xs text-slate-300">
          <div className="font-mono text-[10px] uppercase tracking-wider text-slate-400">
            {active.label} · standby (no active live broadcast)
          </div>
          <p className="mt-2 text-slate-400">
            {active.blurb} Switch to <strong>NASA · ISS HD</strong>, <strong>NSF · 24/7 Pads</strong>, or{' '}
            <strong>LabPadre · Starbase</strong> for continuous 24/7 live streams.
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
          <div className="aspect-video w-full overflow-hidden rounded-lg border border-mission-edge bg-black">
            <iframe
              key={currentStream.videoId}
              title={currentStream.title}
              src={`https://www.youtube.com/embed/${currentStream.videoId}?autoplay=1&mute=1`}
              allow="autoplay; encrypted-media; picture-in-picture"
              allowFullScreen
              referrerPolicy="origin"
              className="h-full w-full border-0"
            />
          </div>
          <div className="flex items-start justify-between gap-2 font-mono text-[10px] text-slate-400">
            <div className="min-w-0">
              <div className="truncate font-semibold text-slate-200">{currentStream.title}</div>
              <div className="truncate text-slate-500">{active.blurb}</div>
            </div>
            <a
              href={`https://www.youtube.com/watch?v=${currentStream.videoId}`}
              target="_blank"
              rel="noopener noreferrer"
              className="shrink-0 rounded border border-mission-edge px-2 py-1 text-mission-accent hover:border-mission-accent"
            >
              YouTube ↗
            </a>
          </div>
        </div>
      )}
    </section>
  );
}

/**
 * Deep Space Ops panel:
 *   1. Interactive Earth–Moon Hill Sphere Asteroid Flyby Radar (SVG) +
 *      Near-Earth Object (NEO) Close Approaches from NASA/JPL SBDB CAD
 *   2. Humans Currently in Space / ISS Expedition Crew Manifest
 */

import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ApiOk, CrewManifest, NearEarthObject } from '@horizon/shared';
import { apiGetWithStatus } from '../../lib/api.js';
import { StatusBadge } from '../../components/common/StatusBadge.js';
import { Skeleton } from '../../components/common/Skeleton.js';
import { FeedFallback } from '../../components/common/FeedFallback.js';
import { formatShortUtcAndBangkok } from '../../lib/time.js';

type Tab = 'neos' | 'crew';

function hashAngle(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 360) * (Math.PI / 180);
}

/** Log-scaled radius so 0.4 LD and 18 LD are both legible on a 96px radar radius. */
function ldToRadius(ld: number, maxR: number): number {
  const clamped = Math.max(0.2, Math.min(25, ld));
  const norm = Math.log10(1 + clamped * 2.2) / Math.log10(1 + 25 * 2.2);
  return 14 + norm * (maxR - 18);
}

function NeoFlybyRadar({
  neos,
  selectedDes,
  onSelect,
}: {
  neos: NearEarthObject[];
  selectedDes: string | null;
  onSelect: (des: string) => void;
}): JSX.Element {
  const size = 210;
  const cx = size / 2;
  const cy = size / 2;
  const maxR = 94;

  const rings = [
    { ld: 1, label: '1 LD (Moon)', stroke: '#38bdf8', dash: '3 3', opacity: 0.7 },
    { ld: 5, label: '5 LD', stroke: '#475569', dash: '2 4', opacity: 0.5 },
    { ld: 15, label: '15 LD', stroke: '#334155', dash: '2 4', opacity: 0.4 },
  ];

  const plotted = useMemo(
    () =>
      neos.map((neo) => {
        const angle = hashAngle(`${neo.designation}-${neo.closeApproachAt}`);
        const r = ldToRadius(neo.distanceLd, maxR);
        const x = cx + Math.cos(angle) * r;
        const y = cy + Math.sin(angle) * r;
        // Tangent trajectory vector arrow
        const vx = -Math.sin(angle) * 10;
        const vy = Math.cos(angle) * 10;
        const dotR = Math.max(2.8, Math.min(6.5, Math.log10(Math.max(5, neo.estDiameterMaxM)) * 2.2));
        return { neo, x, y, vx, vy, dotR };
      }),
    [neos, cx, cy, maxR],
  );

  const selected = neos.find((n) => n.designation === selectedDes) ?? neos[0];

  return (
    <div className="mb-3 flex flex-col items-center gap-2 rounded-lg border border-mission-edge bg-black/55 p-2.5 sm:flex-row">
      <svg
        viewBox={`0 0 ${size} ${size}`}
        className="h-44 w-44 shrink-0 select-none"
        role="img"
        aria-label="Earth-Moon asteroid flyby radar"
      >
        <defs>
          <radialGradient id="neo-bg" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#0ea5e9" stopOpacity="0.16" />
            <stop offset="100%" stopColor="#020617" stopOpacity="0" />
          </radialGradient>
        </defs>
        <circle cx={cx} cy={cy} r={maxR} fill="url(#neo-bg)" />

        {/* Crosshair */}
        <line x1={cx - maxR} y1={cy} x2={cx + maxR} y2={cy} stroke="#1e293b" strokeWidth="0.7" />
        <line x1={cx} y1={cy - maxR} x2={cx} y2={cy + maxR} stroke="#1e293b" strokeWidth="0.7" />

        {/* Distance rings (1 LD = Moon orbit) */}
        {rings.map((ring) => {
          const r = ldToRadius(ring.ld, maxR);
          return (
            <g key={ring.ld}>
              <circle
                cx={cx}
                cy={cy}
                r={r}
                fill="none"
                stroke={ring.stroke}
                strokeWidth={ring.ld === 1 ? 1.1 : 0.7}
                strokeDasharray={ring.dash}
                opacity={ring.opacity}
              />
              <text
                x={cx + 3}
                y={cy - r + 8}
                fill={ring.ld === 1 ? '#7dd3fc' : '#64748b'}
                fontSize="7"
                fontFamily="monospace"
              >
                {ring.label}
              </text>
            </g>
          );
        })}

        {/* Moon marker on the 1 LD ring */}
        <circle cx={cx + ldToRadius(1, maxR)} cy={cy} r="2.6" fill="#cbd5e1" />

        {/* Earth at center */}
        <circle cx={cx} cy={cy} r="5.5" fill="#0ea5e9" stroke="#bae6fd" strokeWidth="1.2" />

        {/* Asteroid flyby plots */}
        {plotted.map(({ neo, x, y, vx, vy, dotR }) => {
          const close = neo.distanceLd < 5;
          const isSel = selected?.designation === neo.designation;
          const color = close ? '#f59e0b' : '#38bdf8';
          return (
            <g
              key={`${neo.designation}-${neo.closeApproachAt}`}
              onClick={() => onSelect(neo.designation)}
              className="cursor-pointer"
            >
              <line
                x1={x - vx * 0.7}
                y1={y - vy * 0.7}
                x2={x + vx}
                y2={y + vy}
                stroke={color}
                strokeWidth={isSel ? 1.4 : 0.8}
                opacity={isSel ? 0.95 : 0.45}
              />
              {isSel ? (
                <circle
                  cx={x}
                  cy={y}
                  r={dotR + 4}
                  fill="none"
                  stroke="#f8fafc"
                  strokeWidth="1"
                  strokeDasharray="2 2"
                />
              ) : null}
              <circle cx={x} cy={y} r={dotR} fill={color} stroke="#040710" strokeWidth="0.8">
                <title>{`${neo.designation} · ${neo.distanceLd.toFixed(2)} LD · ${neo.velocityKms.toFixed(1)} km/s`}</title>
              </circle>
            </g>
          );
        })}
      </svg>

      {selected ? (
        <div className="min-w-0 flex-1 font-mono text-[10px]">
          <div className="text-[9px] uppercase tracking-wider text-sky-400">
            Selected Flyby Vector
          </div>
          <div className="mt-0.5 truncate text-sm font-bold text-slate-100">
            {selected.designation}
          </div>
          <div className="mt-1.5 grid grid-cols-2 gap-1.5">
            <div className="rounded border border-mission-edge bg-mission-panel/70 px-2 py-1">
              <div className="text-[8px] uppercase text-slate-500">Miss Dist</div>
              <div
                className={
                  selected.distanceLd < 5 ? 'font-bold text-amber-300' : 'font-semibold text-sky-300'
                }
              >
                {selected.distanceLd.toFixed(2)} LD
              </div>
            </div>
            <div className="rounded border border-mission-edge bg-mission-panel/70 px-2 py-1">
              <div className="text-[8px] uppercase text-slate-500">Velocity</div>
              <div className="font-semibold text-slate-100">
                {selected.velocityKms.toFixed(1)} km/s
              </div>
            </div>
            <div className="rounded border border-mission-edge bg-mission-panel/70 px-2 py-1">
              <div className="text-[8px] uppercase text-slate-500">Diameter</div>
              <div className="text-slate-200">
                {selected.estDiameterMinM}–{selected.estDiameterMaxM} m
              </div>
            </div>
            <div className="rounded border border-mission-edge bg-mission-panel/70 px-2 py-1">
              <div className="text-[8px] uppercase text-slate-500">Mag H</div>
              <div className="text-slate-200">{selected.absMagnitudeH.toFixed(1)}</div>
            </div>
          </div>
          <div className="mt-1.5 text-[9px] text-slate-400">
            TCA: {formatShortUtcAndBangkok(selected.closeApproachAt).utc} ·{' '}
            <span className="text-sky-300">
              {formatShortUtcAndBangkok(selected.closeApproachAt).bangkok}
            </span>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function DeepSpaceOps(): JSX.Element {
  const [tab, setTab] = useState<Tab>('neos');
  const [selectedNeo, setSelectedNeo] = useState<string | null>(null);

  const neoQuery = useQuery<ApiOk<NearEarthObject[]>>({
    queryKey: ['neos', 'with-status'],
    queryFn: async () => {
      const r = await apiGetWithStatus<NearEarthObject[]>('/neos');
      if (!r.ok) throw new Error(r.error);
      return r;
    },
    staleTime: 30 * 60_000,
  });

  const crewQuery = useQuery<ApiOk<CrewManifest>>({
    queryKey: ['crew', 'with-status'],
    queryFn: async () => {
      const r = await apiGetWithStatus<CrewManifest>('/crew');
      if (!r.ok) throw new Error(r.error);
      return r;
    },
    staleTime: 30 * 60_000,
  });

  const activeAge = tab === 'neos' ? neoQuery.data?.ageMs : crewQuery.data?.ageMs;

  return (
    <section className="hud-panel flex h-full flex-col rounded-xl p-4">
      <header className="mb-3 flex items-center justify-between gap-2">
        <h2 className="font-mono text-xs font-semibold uppercase tracking-widest text-slate-200">
          Deep space ops · JPL &amp; crew
        </h2>
        <StatusBadge status="SNAPSHOT" ageMs={activeAge} />
      </header>

      <div className="mb-3 flex gap-1.5">
        <button
          type="button"
          onClick={() => setTab('neos')}
          aria-pressed={tab === 'neos'}
          className={`rounded-full border px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-wider ${
            tab === 'neos'
              ? 'border-mission-accent bg-mission-accent/15 text-mission-accent'
              : 'border-mission-edge text-slate-400 hover:bg-mission-edge/40'
          }`}
        >
          Asteroid flybys {neoQuery.data ? `(${neoQuery.data.data.length})` : ''}
        </button>
        <button
          type="button"
          onClick={() => setTab('crew')}
          aria-pressed={tab === 'crew'}
          className={`rounded-full border px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-wider ${
            tab === 'crew'
              ? 'border-mission-accent bg-mission-accent/15 text-mission-accent'
              : 'border-mission-edge text-slate-400 hover:bg-mission-edge/40'
          }`}
        >
          Humans in space {crewQuery.data ? `(${crewQuery.data.data.total})` : ''}
        </button>
      </div>

      {tab === 'neos' ? (
        neoQuery.isLoading ? (
          <Skeleton rows={5} />
        ) : neoQuery.isError || !neoQuery.data ? (
          <FeedFallback
            feedName="JPL NEO feed"
            message="close approach catalog unavailable"
            onRetry={() => void neoQuery.refetch()}
          />
        ) : (
          <div className="flex flex-col">
            {neoQuery.data.data.length > 0 ? (
              <NeoFlybyRadar
                neos={neoQuery.data.data}
                selectedDes={selectedNeo}
                onSelect={setSelectedNeo}
              />
            ) : null}
            <ul className="flex max-h-[210px] flex-col gap-1.5 overflow-y-auto pr-1">
              {neoQuery.data.data.map((neo) => {
                const t = formatShortUtcAndBangkok(neo.closeApproachAt);
                const closePass = neo.distanceLd < 5;
                const isSel = selectedNeo === neo.designation;
                return (
                  <li key={`${neo.designation}-${neo.closeApproachAt}`}>
                    <button
                      type="button"
                      onClick={() => setSelectedNeo(neo.designation)}
                      className={`w-full rounded border p-2 text-left font-mono text-[11px] transition-colors ${
                        isSel
                          ? 'border-mission-accent/70 bg-mission-accent/10'
                          : 'border-mission-edge bg-mission-bg/40 hover:border-slate-600'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-100">{neo.designation}</span>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                            closePass
                              ? 'bg-mission-warn/20 text-mission-warn'
                              : 'bg-mission-accent/15 text-mission-accent'
                          }`}
                        >
                          {neo.distanceLd.toFixed(2)} LD
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center justify-between gap-1 text-[10px] text-slate-400">
                        <span>
                          Ø {neo.estDiameterMinM}–{neo.estDiameterMaxM}m ·{' '}
                          {neo.velocityKms.toFixed(1)} km/s
                        </span>
                        <span className="text-[9px] text-slate-500">
                          {t.utc} · {t.bangkok}
                        </span>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        )
      ) : crewQuery.isLoading ? (
        <Skeleton rows={5} />
      ) : crewQuery.isError || !crewQuery.data ? (
        <FeedFallback
          feedName="Humans in space"
          message="orbital crew manifest unavailable"
          onRetry={() => void crewQuery.refetch()}
        />
      ) : (
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between rounded border border-mission-edge bg-mission-bg/50 px-2.5 py-1.5 font-mono text-[11px]">
            <span className="text-slate-300">
              Currently in orbit:{' '}
              <strong className="text-mission-live">{crewQuery.data.data.total}</strong>
            </span>
            {crewQuery.data.data.issExpedition ? (
              <span className="text-[10px] text-mission-accent">
                ISS Exp {crewQuery.data.data.issExpedition}
              </span>
            ) : null}
          </div>
          <ul className="flex max-h-[340px] flex-col gap-1.5 overflow-y-auto pr-1 font-mono text-[11px]">
            {crewQuery.data.data.people.map((p) => (
              <li
                key={`${p.name}-${p.craft}`}
                className="flex items-center justify-between gap-2 rounded border border-mission-edge bg-mission-bg/40 px-2.5 py-1.5"
              >
                <div className="min-w-0">
                  <div className="truncate font-semibold text-slate-100">{p.name}</div>
                  <div className="truncate text-[10px] text-slate-400">
                    {[p.agency, p.position, p.country].filter(Boolean).join(' · ') || 'Flight Crew'}
                  </div>
                </div>
                <span className="shrink-0 rounded border border-mission-live/40 bg-mission-live/10 px-1.5 py-0.5 text-[9px] uppercase text-mission-live">
                  {p.craft}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

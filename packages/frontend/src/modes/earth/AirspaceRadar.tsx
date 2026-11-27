/**
 * LIVE Overhead Airspace & ADS-B Flight Radar (100% key-free via adsb.lol / adsb.fi).
 *
 * Centered with meter-level accuracy on the observer or globe pin:
 *   - Interactive SVG ATC Polar Radar Scope with concentric range rings,
 *     cardinal compass, altitude-coded aircraft blips, directional velocity
 *     heading vectors, and emergency squawk alerts (7700/7600/7500).
 *   - Click any blip or flight row to inspect Callsign, Type, Registration,
 *     Altitude (ft / FL), Ground Speed (kts / km/h), Heading, Climb/Descent rate,
 *     Distance, Bearing, and ADS-B Exchange link.
 *   - Auto-refreshes every 12 seconds with an honest LIVE status badge.
 */

import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Aircraft, AirspaceSnapshot, ApiOk } from '@horizon/shared';
import { apiGetWithStatus } from '../../lib/api.js';
import { useLocation } from '../../context/LocationContext.js';
import { useGlobeStore } from '../../lib/globeStore.js';
import { StatusBadge } from '../../components/common/StatusBadge.js';
import { Skeleton } from '../../components/common/Skeleton.js';
import { FeedFallback } from '../../components/common/FeedFallback.js';
import { compassDir } from '../../lib/orbits.js';

type AltFilter = 'all' | 'low' | 'cruise';
type RangeNm = 50 | 100 | 200;

const NM_TO_KM = 1.852;

function altColor(ac: Aircraft): string {
  if (ac.emergency || ac.squawk === '7700' || ac.squawk === '7600' || ac.squawk === '7500') {
    return '#ef4444';
  }
  if (ac.onGround || ac.altitudeFt < 10_000) return '#22c55e';
  if (ac.altitudeFt < 28_000) return '#38bdf8';
  return '#f59e0b';
}

function formatAlt(ac: Aircraft): string {
  if (ac.onGround) return 'GND';
  if (ac.altitudeFt >= 18_000) return `FL${Math.round(ac.altitudeFt / 100)}`;
  return `${ac.altitudeFt.toLocaleString()} ft`;
}

function verticalArrow(fpm: number | undefined): { text: string; cls: string } {
  if (fpm === undefined || Math.abs(fpm) < 150) return { text: 'LEVEL', cls: 'text-slate-400' };
  if (fpm > 0) return { text: `↑ +${fpm} fpm`, cls: 'text-mission-live' };
  return { text: `↓ ${fpm} fpm`, cls: 'text-sky-400' };
}

export function AirspaceRadar(): JSX.Element {
  const { location } = useLocation();
  const pin = useGlobeStore((s) => s.pin);
  const lat = pin?.lat ?? location.lat;
  const lon = pin?.lon ?? location.lon;
  const placeLabel = pin
    ? pin.label ?? `Pin (${pin.lat.toFixed(2)}, ${pin.lon.toFixed(2)})`
    : (location.label?.split(',')[0] ?? `${lat.toFixed(2)}, ${lon.toFixed(2)}`);

  const [radiusNm, setRadiusNm] = useState<RangeNm>(100);
  const [altFilter, setAltFilter] = useState<AltFilter>('all');
  const [selectedHex, setSelectedHex] = useState<string | null>(null);

  const { data: result, isLoading, isError, refetch } = useQuery<ApiOk<AirspaceSnapshot>>({
    queryKey: ['airspace', lat.toFixed(2), lon.toFixed(2), radiusNm],
    queryFn: async () => {
      const r = await apiGetWithStatus<AirspaceSnapshot>(
        `/airspace?lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}&radiusNm=${radiusNm}`,
      );
      if (!r.ok) throw new Error(r.error);
      return r;
    },
    staleTime: 10_000,
    refetchInterval: 12_000,
  });

  const allAircraft = useMemo(() => result?.data.aircraft ?? [], [result]);
  const filtered = useMemo(() => {
    if (altFilter === 'low') return allAircraft.filter((a) => !a.onGround && a.altitudeFt < 15_000);
    if (altFilter === 'cruise') return allAircraft.filter((a) => a.altitudeFt >= 28_000);
    return allAircraft;
  }, [allAircraft, altFilter]);

  const selected = useMemo(
    () => filtered.find((a) => a.hex === selectedHex) ?? filtered[0] ?? null,
    [filtered, selectedHex],
  );

  const maxRangeKm = radiusNm * NM_TO_KM;
  const scopeSize = 300;
  const cx = scopeSize / 2;
  const cy = scopeSize / 2;
  const scopeR = 132;

  return (
    <section className="hud-panel flex flex-col gap-3 rounded-xl p-3.5 sm:p-4">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="truncate font-mono text-xs font-semibold uppercase tracking-widest text-slate-100">
            Live Airspace Radar · {placeLabel}
          </h2>
          <div className="font-mono text-[10px] text-slate-400">
            {result?.data
              ? `${result.data.total} aircraft within ${radiusNm} nm (${Math.round(maxRangeKm)} km) · ${result.data.source}`
              : 'ADS-B live transponder sweep'}
          </div>
        </div>
        <StatusBadge status={result?.status ?? 'LIVE'} ageMs={result?.ageMs} />
      </header>

      {/* Range & Altitude filters */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 font-mono text-[10px]">
        <div className="flex gap-1">
          {([50, 100, 200] as RangeNm[]).map((nm) => (
            <button
              key={nm}
              type="button"
              onClick={() => setRadiusNm(nm)}
              aria-pressed={radiusNm === nm}
              className={`rounded-full border px-2 py-0.5 ${
                radiusNm === nm
                  ? 'border-mission-accent bg-mission-accent/15 text-mission-accent'
                  : 'border-mission-edge text-slate-400 hover:bg-mission-edge/40'
              }`}
            >
              {nm} nm
            </button>
          ))}
        </div>
        <div className="flex gap-1">
          {(
            [
              ['all', 'All'],
              ['low', '<15k ft'],
              ['cruise', 'FL280+'],
            ] as Array<[AltFilter, string]>
          ).map(([id, lbl]) => (
            <button
              key={id}
              type="button"
              onClick={() => setAltFilter(id)}
              aria-pressed={altFilter === id}
              className={`rounded border px-2 py-0.5 ${
                altFilter === id
                  ? 'border-mission-live/60 bg-mission-live/15 text-mission-live'
                  : 'border-mission-edge text-slate-400'
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>
      </div>

      {isLoading ? (
        <Skeleton rows={6} />
      ) : isError || !result ? (
        <FeedFallback
          feedName="airspace radar"
          message="ADS-B transponder feeds temporarily unavailable"
          onRetry={() => void refetch()}
        />
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[260px_1fr]">
          {/* Interactive SVG ATC Polar Radar Scope */}
          <div className="flex flex-col items-center">
            <svg
              viewBox={`0 0 ${scopeSize} ${scopeSize}`}
              className="aspect-square w-full max-w-[260px] rounded-full border border-emerald-500/30 bg-[#030b0a] shadow-[inset_0_0_32px_rgba(16,185,129,0.12)]"
              role="img"
              aria-label={`Live ATC radar scope centered on ${placeLabel}`}
            >
              {/* Concentric range rings */}
              {[0.33, 0.66, 1].map((frac, idx) => (
                <g key={frac}>
                  <circle
                    cx={cx}
                    cy={cy}
                    r={scopeR * frac}
                    fill="none"
                    stroke="rgba(52, 211, 153, 0.18)"
                    strokeWidth="1"
                    strokeDasharray={idx < 2 ? '3 3' : undefined}
                  />
                  <text
                    x={cx + 3}
                    y={cy - scopeR * frac + 10}
                    fill="rgba(52, 211, 153, 0.55)"
                    fontSize="8"
                    fontFamily="ui-monospace, monospace"
                  >
                    {Math.round(radiusNm * frac)}nm
                  </text>
                </g>
              ))}

              {/* Crosshairs + Cardinal compass */}
              <line x1={cx - scopeR} y1={cy} x2={cx + scopeR} y2={cy} stroke="rgba(52, 211, 153, 0.14)" strokeWidth="1" />
              <line x1={cx} y1={cy - scopeR} x2={cx} y2={cy + scopeR} stroke="rgba(52, 211, 153, 0.14)" strokeWidth="1" />
              <text x={cx} y={13} textAnchor="middle" fill="#6ee7b7" fontSize="9" fontWeight="bold" fontFamily="ui-monospace, monospace">N</text>
              <text x={cx} y={scopeSize - 6} textAnchor="middle" fill="#6ee7b7" fontSize="9" fontWeight="bold" fontFamily="ui-monospace, monospace">S</text>
              <text x={scopeSize - 8} y={cy + 3} textAnchor="middle" fill="#6ee7b7" fontSize="9" fontWeight="bold" fontFamily="ui-monospace, monospace">E</text>
              <text x={9} y={cy + 3} textAnchor="middle" fill="#6ee7b7" fontSize="9" fontWeight="bold" fontFamily="ui-monospace, monospace">W</text>

              {/* Observer center dot */}
              <circle cx={cx} cy={cy} r={3.5} fill="#38bdf8" stroke="#e0f2fe" strokeWidth="1" />

              {/* Live aircraft blips with directional velocity vectors + de-cluttered labels */}
              {(() => {
                const labeledCoords: Array<{ x: number; y: number }> = [];
                if (selected) {
                  const sFrac = Math.min(0.98, selected.distanceKm / maxRangeKm);
                  const sBrg = (selected.bearingDeg * Math.PI) / 180;
                  labeledCoords.push({
                    x: cx + Math.sin(sBrg) * sFrac * scopeR,
                    y: cy - Math.cos(sBrg) * sFrac * scopeR,
                  });
                }
                return filtered.map((ac) => {
                  const frac = Math.min(0.98, ac.distanceKm / maxRangeKm);
                  const brgRad = (ac.bearingDeg * Math.PI) / 180;
                  const x = cx + Math.sin(brgRad) * frac * scopeR;
                  const y = cy - Math.cos(brgRad) * frac * scopeR;
                  const trkRad = (ac.trackDeg * Math.PI) / 180;
                  const vecLen = ac.onGround ? 0 : Math.min(14, Math.max(6, ac.groundSpeedKts / 40));
                  const vx = x + Math.sin(trkRad) * vecLen;
                  const vy = y - Math.cos(trkRad) * vecLen;
                  const color = altColor(ac);
                  const isSelected = selected?.hex === ac.hex;

                  let showLabel = isSelected;
                  if (!showLabel && labeledCoords.length < 5) {
                    const tooClose = labeledCoords.some((p) => Math.hypot(p.x - x, p.y - y) < 34);
                    if (!tooClose) {
                      showLabel = true;
                      labeledCoords.push({ x, y });
                    }
                  }

                  return (
                    <g
                      key={ac.hex}
                      onClick={() => setSelectedHex(ac.hex)}
                      className="cursor-pointer"
                    >
                      {vecLen > 0 ? (
                        <line x1={x} y1={y} x2={vx} y2={vy} stroke={color} strokeWidth={isSelected ? 2 : 1.2} strokeOpacity={0.85} />
                      ) : null}
                      {isSelected ? (
                        <circle cx={x} cy={y} r={8} fill="none" stroke="#ffffff" strokeWidth="1.2" />
                      ) : null}
                      <circle cx={x} cy={y} r={isSelected ? 4 : 2.8} fill={color} />
                      {showLabel ? (
                        <text
                          x={x + 5}
                          y={y - 4}
                          fill={isSelected ? '#ffffff' : '#cbd5e1'}
                          fontSize={isSelected ? '8.5' : '7'}
                          fontWeight={isSelected ? 'bold' : 'normal'}
                          fontFamily="ui-monospace, monospace"
                        >
                          {ac.callsign}
                        </text>
                      ) : null}
                    </g>
                  );
                });
              })()}
            </svg>

            {/* Altitude legend */}
            <div className="mt-2 flex flex-wrap justify-center gap-2.5 font-mono text-[9px] text-slate-400">
              <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-mission-live" />&lt;10k ft</span>
              <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-mission-accent" />10–28k</span>
              <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-mission-warn" />FL280+</span>
            </div>
          </div>

          {/* Selected Aircraft Telemetry Inspector + Live Table */}
          <div className="flex min-w-0 flex-col gap-2">
            {selected ? (
              <div className="rounded-lg border border-mission-accent/40 bg-mission-bg/70 p-2.5 font-mono text-[11px]">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="text-sm font-bold text-slate-100">{selected.callsign}</span>
                    {selected.aircraftType ? (
                      <span className="ml-1.5 rounded border border-mission-edge px-1.5 py-0.5 text-[9px] text-mission-accent">
                        {selected.aircraftType}
                      </span>
                    ) : null}
                    {selected.registration ? (
                      <span className="ml-1 text-[10px] text-slate-400">{selected.registration}</span>
                    ) : null}
                  </div>
                  <a
                    href={`https://globe.adsbexchange.com/?icao=${selected.hex}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="shrink-0 text-[10px] text-mission-accent underline"
                  >
                    track ↗
                  </a>
                </div>
                <div className="mt-2 grid grid-cols-3 gap-1.5 text-[10px]">
                  <div>
                    <div className="text-[8px] uppercase text-slate-500">Altitude</div>
                    <div className="text-slate-100">{formatAlt(selected)}</div>
                  </div>
                  <div>
                    <div className="text-[8px] uppercase text-slate-500">Speed</div>
                    <div className="text-slate-100">
                      {selected.groundSpeedKts} kt ({Math.round(selected.groundSpeedKts * 1.852)} km/h)
                    </div>
                  </div>
                  <div>
                    <div className="text-[8px] uppercase text-slate-500">Vert Rate</div>
                    <div className={verticalArrow(selected.verticalRateFpm).cls}>
                      {verticalArrow(selected.verticalRateFpm).text}
                    </div>
                  </div>
                  <div>
                    <div className="text-[8px] uppercase text-slate-500">Distance</div>
                    <div className="text-slate-200">{selected.distanceKm.toFixed(1)} km</div>
                  </div>
                  <div>
                    <div className="text-[8px] uppercase text-slate-500">Bearing</div>
                    <div className="text-slate-200">
                      {selected.bearingDeg}° {compassDir(selected.bearingDeg)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[8px] uppercase text-slate-500">Hdg / Sqk</div>
                    <div className="text-slate-200">
                      {selected.trackDeg}° / {selected.squawk ?? '—'}
                    </div>
                  </div>
                </div>
              </div>
            ) : null}

            {/* Live overhead flight list */}
            {filtered.length === 0 ? (
              <div className="text-xs text-slate-500">No aircraft matching filter in this airspace.</div>
            ) : (
              <ul className="flex max-h-[215px] flex-col gap-1 overflow-y-auto pr-1 font-mono text-[10px]">
                {filtered.slice(0, 25).map((ac) => {
                  const active = selected?.hex === ac.hex;
                  return (
                    <li key={ac.hex}>
                      <button
                        type="button"
                        onClick={() => setSelectedHex(ac.hex)}
                        className={`flex w-full items-center justify-between gap-2 rounded border px-2 py-1 text-left transition-colors ${
                          active
                            ? 'border-mission-accent bg-mission-accent/15 text-slate-100'
                            : 'border-mission-edge/60 bg-mission-bg/40 text-slate-300 hover:border-slate-500'
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span
                            className="h-2 w-2 shrink-0 rounded-full"
                            style={{ backgroundColor: altColor(ac) }}
                          />
                          <span className="truncate font-semibold">{ac.callsign}</span>
                          {ac.aircraftType ? (
                            <span className="text-[9px] text-slate-500">{ac.aircraftType}</span>
                          ) : null}
                        </div>
                        <div className="flex shrink-0 items-center gap-2 text-right">
                          <span className="text-slate-300">{formatAlt(ac)}</span>
                          <span className="w-12 text-slate-400">{ac.groundSpeedKts}kt</span>
                          <span className="w-12 text-mission-accent">{ac.distanceKm.toFixed(0)}km</span>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

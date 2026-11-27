/**
 * SpaceX Launch "Battle Stations" Theater.
 *
 * Fullscreen cinematic glass-cockpit flight telemetry simulator & live webcast
 * deck for SpaceX Falcon 9 / Falcon Heavy / Starship missions.
 * Features:
 *   - Interactive Mission Elapsed Time (T-00:10 → T+08:45) with Play/Pause/Speed/Scrub
 *   - Animated SVG Ascent Trajectory Profile with Stage 2 orbital arc & Stage 1
 *     booster recovery split path (ASDS / RTLS / Catch Tower)
 *   - Live Velocity (km/h), Altitude (km), Downrange (km), G-Load, & LOX/Fuel gauges
 *   - Mission Milestone Timeline (Ignition → Liftoff → Max-Q → MECO → Stage Sep →
 *     Entry Burn → Landing Burn → Touchdown → SECO) with optional Web Audio countdown ticks
 *   - Split-screen live webcast / Starbase 24/7 cam when available
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import type { Launch, SpaceXPadWeather } from '@horizon/shared';
import { countdown, formatCountdown, formatUtcAndBangkok } from '../../lib/time.js';
import { soundscape } from '../../lib/soundscape.js';

interface Props {
  open: boolean;
  onClose: () => void;
  launch?: Launch;
  padWeather?: SpaceXPadWeather;
}

interface Milestone {
  tSec: number;
  label: string;
  detail: string;
}

const MILESTONES: Milestone[] = [
  { tSec: -10, label: 'TERMINAL COUNT', detail: 'Flight computer in startup; strongback retracting' },
  { tSec: 0, label: 'LIFTOFF', detail: 'Full thrust; vehicle clears launch tower' },
  { tSec: 72, label: 'MAX-Q', detail: 'Peak aerodynamic pressure through lower atmosphere' },
  { tSec: 152, label: 'MECO', detail: 'Main Engine Cutoff — first stage shuts down' },
  { tSec: 156, label: 'STAGE SEP + SES-1', detail: 'Upper stage separates and ignites for orbit' },
  { tSec: 375, label: 'ENTRY BURN', detail: 'First stage supersonic retropropulsion re-entry' },
  { tSec: 485, label: 'LANDING BURN', detail: 'Final hoverslam deceleration toward recovery zone' },
  { tSec: 505, label: 'BOOSTER TOUCHDOWN', detail: 'First stage secured on recovery platform' },
  { tSec: 522, label: 'SECO · ORBIT', detail: 'Second Engine Cutoff — nominal parking orbit achieved' },
];

const MAX_T_SEC = 530;

function formatMet(tSec: number): string {
  const sign = tSec < 0 ? '-' : '+';
  const abs = Math.abs(Math.round(tSec));
  const m = Math.floor(abs / 60)
    .toString()
    .padStart(2, '0');
  const s = (abs % 60).toString().padStart(2, '0');
  return `T${sign}00:${m}:${s}`;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function computeTelemetry(tSec: number): {
  altKm: number;
  downrangeKm: number;
  velKmh: number;
  gLoad: number;
  s1PropPct: number;
  s2PropPct: number;
  boosterAltKm: number;
  boosterDownrangeKm: number;
  boosterSeparated: boolean;
  boosterLanded: boolean;
} {
  if (tSec <= 0) {
    return {
      altKm: 0,
      downrangeKm: 0,
      velKmh: 0,
      gLoad: 1.0,
      s1PropPct: 100,
      s2PropPct: 100,
      boosterAltKm: 0,
      boosterDownrangeKm: 0,
      boosterSeparated: false,
      boosterLanded: false,
    };
  }

  // Stage 1 ascent (0..152s) -> Stage 2 ascent (156..522s)
  let altKm: number;
  let downrangeKm: number;
  let velKmh: number;
  let gLoad: number;

  if (tSec <= 152) {
    const p = tSec / 152;
    altKm = 68 * Math.pow(p, 1.75);
    downrangeKm = 115 * Math.pow(p, 2.2);
    velKmh = 8250 * Math.pow(p, 1.6);
    gLoad = 1.25 + 2.65 * Math.pow(p, 1.4);
  } else {
    const p = clamp((tSec - 152) / (522 - 152), 0, 1);
    altKm = 68 + 142 * Math.sin(p * (Math.PI / 2));
    downrangeKm = 115 + 1480 * Math.pow(p, 1.28);
    velKmh = 8250 + (27_450 - 8250) * Math.pow(p, 0.92);
    gLoad = tSec > 522 ? 0 : 0.9 + 2.2 * p;
  }

  const s1PropPct = tSec <= 152 ? clamp(100 - (tSec / 152) * 91, 9, 100) : clamp(9 - ((tSec - 375) / 130) * 8.5, 0.5, 9);
  const s2PropPct = tSec <= 156 ? 100 : clamp(100 - ((tSec - 156) / (522 - 156)) * 96, 4, 100);

  // Booster ballistic arc after separation (156s..505s)
  let boosterAltKm = altKm;
  let boosterDownrangeKm = downrangeKm;
  const boosterSeparated = tSec >= 156;
  const boosterLanded = tSec >= 505;
  if (boosterSeparated) {
    const bp = clamp((tSec - 156) / (505 - 156), 0, 1);
    // Peaks at ~135 km apogee at bp=0.36, then descends smoothly to 0 km at 630 km downrange
    boosterAltKm = Math.max(0, 68 * (1 - bp) + 92 * Math.sin(bp * Math.PI) * (1 - 0.35 * bp));
    if (boosterLanded) boosterAltKm = 0;
    boosterDownrangeKm = 115 + 515 * Math.pow(bp, 0.85);
  }

  return {
    altKm,
    downrangeKm,
    velKmh,
    gLoad,
    s1PropPct,
    s2PropPct,
    boosterAltKm,
    boosterDownrangeKm,
    boosterSeparated,
    boosterLanded,
  };
}

function extractYouTubeId(url: string | undefined): string | null {
  if (!url) return null;
  const m = /(?:youtube\.com\/(?:watch\?v=|live\/|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/.exec(url);
  return m?.[1] ?? null;
}

export function LaunchTheater({
  open,
  onClose,
  launch,
  padWeather,
}: Props): JSX.Element | null {
  const [tSec, setTSec] = useState(-10);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState<1 | 5 | 15>(5);
  const [clockNow, setClockNow] = useState(() => new Date());
  const lastBeepSecRef = useRef<number>(-999);

  useEffect(() => {
    if (!open) return;
    const id = window.setInterval(() => setClockNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, [open]);

  // Escape closes theater
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  // Simulation playback loop
  useEffect(() => {
    if (!open || !playing) return;
    const id = window.setInterval(() => {
      setTSec((prev) => {
        const next = prev + 0.25 * speed;
        if (next >= MAX_T_SEC) {
          setPlaying(false);
          return MAX_T_SEC;
        }
        return next;
      });
    }, 250);
    return () => window.clearInterval(id);
  }, [open, playing, speed]);

  // Terminal countdown audio ticks (-10..0)
  useEffect(() => {
    if (!open || !playing) return;
    const rounded = Math.floor(tSec);
    if (rounded >= -10 && rounded <= 0 && rounded !== lastBeepSecRef.current) {
      lastBeepSecRef.current = rounded;
      soundscape.playCountdownTick(rounded === 0);
    }
  }, [open, playing, tSec]);

  const telem = useMemo(() => computeTelemetry(tSec), [tSec]);

  // Precompute full reference trajectory paths for SVG (620 x 250)
  const paths = useMemo(() => {
    const mapX = (dr: number): number => 40 + (clamp(dr, 0, 1650) / 1650) * 550;
    const mapY = (alt: number): number => 218 - (clamp(alt, 0, 230) / 230) * 185;

    const s2Pts: string[] = [];
    for (let t = 0; t <= 525; t += 10) {
      const d = computeTelemetry(t);
      s2Pts.push(`${mapX(d.downrangeKm).toFixed(1)},${mapY(d.altKm).toFixed(1)}`);
    }
    const bPts: string[] = [];
    for (let t = 156; t <= 505; t += 10) {
      const d = computeTelemetry(t);
      bPts.push(`${mapX(d.boosterDownrangeKm).toFixed(1)},${mapY(d.boosterAltKm).toFixed(1)}`);
    }
    return {
      s2Path: `M ${s2Pts.join(' L ')}`,
      boosterPath: `M ${bPts.join(' L ')}`,
      mapX,
      mapY,
    };
  }, []);

  if (!open) return null;

  const activeMilestoneIdx = MILESTONES.reduce(
    (acc, m, idx) => (tSec >= m.tSec ? idx : acc),
    0,
  );
  const currentMilestone = MILESTONES[activeMilestoneIdx]!;
  const rocketX = paths.mapX(telem.downrangeKm);
  const rocketY = paths.mapY(telem.altKm);
  const boosterX = paths.mapX(telem.boosterDownrangeKm);
  const boosterY = paths.mapY(telem.boosterAltKm);

  const stage = launch?.stages?.[0];
  const recoveryLabel = stage?.landingLocation ?? 'ASDS Drone Ship';
  // Per project rules: embed live launch webcast ONLY when webcastLive === true.
  const webcastVideoId = launch?.webcastLive ? extractYouTubeId(launch.webcasts[0]?.url) : null;
  const times = launch ? formatUtcAndBangkok(launch.net) : null;
  const liveCd = launch ? formatCountdown(countdown(launch.net, clockNow)) : null;

  return (
    <div
      className="fixed inset-0 z-[65] flex h-[100dvh] flex-col overflow-y-auto bg-[#040710] p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="SpaceX Launch Battle Stations Theater"
    >
      {/* Top Flight Director Header */}
      <header className="glass-hud mb-3 flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-xl px-4 py-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 font-mono text-[10px]">
            <span className="rounded border border-orange-400/60 bg-orange-500/20 px-2 py-0.5 font-bold uppercase tracking-widest text-orange-300">
              BATTLE STATIONS · LAUNCH THEATER
            </span>
            <span className="rounded border border-mission-accent/40 bg-mission-accent/10 px-2 py-0.5 text-mission-accent">
              TRAJECTORY SIMULATOR
            </span>
            {padWeather ? (
              <span className="rounded border border-mission-live/50 bg-mission-live/15 px-2 py-0.5 text-mission-live">
                PAD WX: {padWeather.verdict} ({padWeather.windKph.toFixed(0)} km/h)
              </span>
            ) : null}
          </div>
          <h2 className="mt-1 truncate font-mono text-base font-bold text-slate-100 sm:text-lg">
            {launch?.name ?? 'Falcon 9 Block 5 · Orbital Ascent Profile'}
          </h2>
          {times ? (
            <div className="font-mono text-[10px] text-slate-400">
              {launch?.pad.name} · UTC {times.utc} · <span className="text-sky-300">BKK {times.bangkok}</span>
            </div>
          ) : null}
        </div>

        <div className="flex items-center gap-3">
          <div className="rounded-lg border border-orange-400/50 bg-black/70 px-3.5 py-1.5 text-right font-mono">
            <div className="text-[9px] uppercase tracking-widest text-slate-400">MISSION CLOCK</div>
            <div className="text-xl font-bold text-orange-300 sm:text-2xl">{formatMet(tSec)}</div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-mission-edge bg-mission-panel px-3 py-2 font-mono text-xs uppercase text-slate-300 hover:border-orange-400 hover:text-orange-300"
          >
            ✕ Exit (Esc)
          </button>
        </div>
      </header>

      {/* Main Split-Screen Cockpit */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 xl:grid-cols-[1.45fr_1fr]">
        {/* Left: Live Ascent Trajectory & Flight Instruments */}
        <div className="hud-panel hud-panel-orange flex flex-col gap-2.5 rounded-xl p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[10px]">
            <div className="flex items-center gap-2">
              <span className="uppercase tracking-widest text-orange-300">
                Ascent &amp; Recovery Profile · {stage?.serial ?? 'Stage 1'} → {recoveryLabel}
              </span>
              <span className="rounded border border-amber-400/50 bg-amber-500/15 px-1.5 py-0.5 text-[9px] uppercase text-amber-300">
                SIMULATED
              </span>
            </div>
            <span className="text-slate-400">
              PHASE: <strong className="text-sky-300">{currentMilestone.label}</strong>
            </span>
          </div>

          {/* Interactive SVG Trajectory Curve */}
          <div className="relative overflow-hidden rounded-lg border border-mission-edge bg-black/80 p-1.5">
            <svg viewBox="0 0 620 250" className="h-52 w-full sm:h-56">
              <defs>
                <linearGradient id="atmo" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#020617" />
                  <stop offset="70%" stopColor="#082f49" stopOpacity="0.45" />
                  <stop offset="100%" stopColor="#0ea5e9" stopOpacity="0.28" />
                </linearGradient>
              </defs>
              <rect x="0" y="0" width="620" height="250" fill="url(#atmo)" />

              {/* Kármán Line (100 km) */}
              <line
                x1="35"
                y1={paths.mapY(100)}
                x2="600"
                y2={paths.mapY(100)}
                stroke="#38bdf8"
                strokeWidth="0.8"
                strokeDasharray="4 4"
                opacity="0.55"
              />
              <text
                x="490"
                y={paths.mapY(100) - 5}
                fill="#7dd3fc"
                fontSize="8.5"
                fontFamily="monospace"
              >
                KÁRMÁN LINE (100 km)
              </text>

              {/* Earth surface horizon */}
              <path d="M 0 220 Q 310 212 620 225 L 620 250 L 0 250 Z" fill="#0b1326" stroke="#1e3a5f" strokeWidth="1.2" />

              {/* Planned Orbital Trajectory & Booster Return Path */}
              <path d={paths.s2Path} fill="none" stroke="#38bdf8" strokeWidth="1.5" strokeDasharray="4 4" opacity="0.4" />
              <path d={paths.boosterPath} fill="none" stroke="#f97316" strokeWidth="1.3" strokeDasharray="3 4" opacity="0.45" />

              {/* Launch Pad + Drone Ship markers */}
              <circle cx={paths.mapX(0)} cy={paths.mapY(0)} r="3.5" fill="#22c55e" />
              <text x={paths.mapX(0) - 8} y="236" fill="#94a3b8" fontSize="8" fontFamily="monospace">
                PAD
              </text>
              <rect x={paths.mapX(630) - 10} y={paths.mapY(0) - 2} width="20" height="4" rx="1" fill="#fb923c" />
              <text x={paths.mapX(630) - 24} y="236" fill="#fdba74" fontSize="8" fontFamily="monospace">
                {recoveryLabel.slice(0, 12)}
              </text>

              {/* Active Stage 1 Booster marker (after sep) — label positioned BELOW dot so it never collides with Stage 2 */}
              {telem.boosterSeparated ? (
                <g>
                  <circle
                    cx={boosterX}
                    cy={boosterY}
                    r={telem.boosterLanded ? 5 : 4}
                    fill={telem.boosterLanded ? '#22c55e' : '#fb923c'}
                    stroke="#fff7ed"
                    strokeWidth="1.2"
                  />
                  <text
                    x={Math.min(505, boosterX + 8)}
                    y={Math.min(212, boosterY + 13)}
                    fill={telem.boosterLanded ? '#4ade80' : '#fdba74'}
                    fontSize="8.5"
                    fontFamily="monospace"
                  >
                    {telem.boosterLanded ? '✓ BOOSTER LANDED' : `S1 · ${telem.boosterAltKm.toFixed(0)} km`}
                  </text>
                </g>
              ) : null}

              {/* Active Upper Stage / Vehicle marker — label positioned ABOVE dot */}
              <g>
                <circle cx={rocketX} cy={rocketY} r="9" fill="#38bdf8" opacity="0.22" />
                <circle cx={rocketX} cy={rocketY} r="4.5" fill="#e0f2fe" stroke="#38bdf8" strokeWidth="1.5" />
                <text
                  x={Math.min(460, rocketX + 8)}
                  y={Math.max(16, rocketY - 12)}
                  fill="#e0f2fe"
                  fontSize="9"
                  fontWeight="bold"
                  fontFamily="monospace"
                >
                  {tSec >= 522 ? '✓ ORBIT INSERTION' : `S2 · ${telem.altKm.toFixed(1)} km · ${Math.round(telem.velKmh).toLocaleString()} km/h`}
                </text>
              </g>
            </svg>
          </div>

          {/* Flight Telemetry Instrument Strip */}
          <div className="grid grid-cols-2 gap-2 font-mono sm:grid-cols-4">
            <div className="rounded-lg border border-mission-edge bg-mission-bg/75 p-2.5">
              <div className="text-[9px] uppercase text-slate-400">VELOCITY</div>
              <div className="mt-0.5 text-lg font-bold text-sky-300">
                {Math.round(telem.velKmh).toLocaleString()}
              </div>
              <div className="text-[9px] text-slate-500">km/h</div>
            </div>
            <div className="rounded-lg border border-mission-edge bg-mission-bg/75 p-2.5">
              <div className="text-[9px] uppercase text-slate-400">ALTITUDE</div>
              <div className="mt-0.5 text-lg font-bold text-slate-100">
                {telem.altKm.toFixed(1)}
              </div>
              <div className="text-[9px] text-slate-500">km</div>
            </div>
            <div className="rounded-lg border border-mission-edge bg-mission-bg/75 p-2.5">
              <div className="text-[9px] uppercase text-slate-400">DOWNRANGE</div>
              <div className="mt-0.5 text-lg font-bold text-slate-100">
                {telem.downrangeKm.toFixed(0)}
              </div>
              <div className="text-[9px] text-slate-500">km</div>
            </div>
            <div className="rounded-lg border border-mission-edge bg-mission-bg/75 p-2.5">
              <div className="text-[9px] uppercase text-slate-400">AXIAL G-LOAD</div>
              <div className="mt-0.5 text-lg font-bold text-orange-300">
                {telem.gLoad.toFixed(2)} G
              </div>
              <div className="text-[9px] text-slate-500">telemetry</div>
            </div>
          </div>

          {/* Propellant Gauges */}
          <div className="grid grid-cols-2 gap-2 font-mono text-[10px]">
            <div className="rounded border border-mission-edge bg-mission-bg/60 p-2">
              <div className="flex justify-between text-slate-400">
                <span>STAGE 1 PROPELLANT</span>
                <span className="text-orange-300">{telem.s1PropPct.toFixed(0)}%</span>
              </div>
              <div className="mt-1 h-2 overflow-hidden rounded bg-mission-edge">
                <div
                  className="h-full bg-gradient-to-r from-orange-500 to-amber-300 transition-all"
                  style={{ width: `${telem.s1PropPct}%` }}
                />
              </div>
            </div>
            <div className="rounded border border-mission-edge bg-mission-bg/60 p-2">
              <div className="flex justify-between text-slate-400">
                <span>STAGE 2 PROPELLANT</span>
                <span className="text-sky-300">{telem.s2PropPct.toFixed(0)}%</span>
              </div>
              <div className="mt-1 h-2 overflow-hidden rounded bg-mission-edge">
                <div
                  className="h-full bg-gradient-to-r from-sky-500 to-cyan-300 transition-all"
                  style={{ width: `${telem.s2PropPct}%` }}
                />
              </div>
            </div>
          </div>

          {/* Playback Controls */}
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-mission-edge bg-mission-bg/80 px-3 py-2 font-mono text-[10px]">
            <button
              type="button"
              onClick={() => setPlaying((p) => !p)}
              className="rounded border border-orange-400/60 bg-orange-500/15 px-2.5 py-1 font-semibold text-orange-300 hover:bg-orange-500/25"
            >
              {playing ? '❚❚ Pause' : '▶ Play'}
            </button>
            <button
              type="button"
              onClick={() => {
                setTSec(-10);
                setPlaying(true);
              }}
              className="rounded border border-mission-edge px-2 py-1 text-slate-300 hover:border-mission-accent"
            >
              ↺ T-10s
            </button>
            <div className="flex gap-1">
              {([1, 5, 15] as const).map((sp) => (
                <button
                  key={sp}
                  type="button"
                  onClick={() => setSpeed(sp)}
                  className={`rounded border px-2 py-1 ${
                    speed === sp
                      ? 'border-mission-accent bg-mission-accent/15 text-mission-accent'
                      : 'border-mission-edge text-slate-400'
                  }`}
                >
                  {sp}x
                </button>
              ))}
            </div>
            <input
              type="range"
              min={-10}
              max={MAX_T_SEC}
              step={1}
              value={Math.round(tSec)}
              onChange={(e) => setTSec(Number(e.target.value))}
              aria-label="Mission elapsed time scrubber"
              className="min-w-[120px] flex-1"
            />
          </div>
        </div>

        {/* Right: Webcast / Standby + Compact Scrollable Mission Timeline */}
        <div className="flex min-h-0 flex-col gap-2.5">
          <div className="hud-panel shrink-0 rounded-xl p-3">
            <div className="mb-1.5 flex items-center justify-between font-mono text-[10px]">
              <span className="uppercase tracking-widest text-slate-300">
                {webcastVideoId ? 'LIVE MISSION WEBCAST' : 'MISSION WEBCAST STANDBY'}
              </span>
              {webcastVideoId ? (
                <span className="text-mission-live">● LIVE</span>
              ) : (
                <span className="text-slate-400">STANDBY</span>
              )}
            </div>
            {webcastVideoId ? (
              <div className="aspect-video max-h-[210px] w-full overflow-hidden rounded-lg border border-mission-edge bg-black">
                <iframe
                  title="Launch Theater Live Feed"
                  src={`https://www.youtube.com/embed/${webcastVideoId}?autoplay=1&mute=1`}
                  allow="autoplay; encrypted-media; picture-in-picture"
                  allowFullScreen
                  referrerPolicy="origin"
                  className="h-full w-full"
                />
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center gap-1.5 rounded-lg border border-mission-edge bg-black/60 px-4 py-5 text-center font-mono">
                <div className="text-[10px] uppercase tracking-widest text-slate-400">
                  Webcast embeds automatically when live
                </div>
                {liveCd ? (
                  <div className="text-2xl font-bold text-orange-300">{liveCd}</div>
                ) : null}
                {times ? (
                  <div className="text-[10px] text-slate-400">
                    {times.utc} · <span className="text-sky-300">{times.bangkok}</span>
                  </div>
                ) : null}
                {launch?.url ? (
                  <a
                    href={launch.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-1 rounded border border-mission-accent/50 bg-mission-accent/10 px-2.5 py-1 text-[10px] uppercase text-mission-accent hover:bg-mission-accent/20"
                  >
                    Open Mission Page ↗
                  </a>
                ) : null}
              </div>
            )}
          </div>

          <div className="hud-panel flex min-h-0 flex-1 flex-col rounded-xl p-3">
            <div className="mb-1.5 shrink-0 font-mono text-[10px] uppercase tracking-widest text-slate-300">
              Flight Events Timeline
            </div>
            <ol className="flex flex-1 flex-col gap-1 overflow-y-auto pr-1 font-mono text-[10px]">
              {MILESTONES.map((m, idx) => {
                const done = idx < activeMilestoneIdx;
                const active = idx === activeMilestoneIdx;
                return (
                  <li key={m.label}>
                    <button
                      type="button"
                      onClick={() => setTSec(m.tSec)}
                      className={`flex w-full items-start justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left transition-colors ${
                        active
                          ? 'border-orange-400/70 bg-orange-500/15 text-orange-200'
                          : done
                            ? 'border-mission-live/30 bg-mission-live/5 text-slate-300'
                            : 'border-mission-edge/60 bg-mission-bg/40 text-slate-500 hover:border-slate-600'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="font-semibold">
                          {done ? '✓ ' : active ? '▸ ' : '○ '}
                          {m.label}
                        </div>
                        <div className="truncate text-[9px] opacity-80">{m.detail}</div>
                      </div>
                      <span className="shrink-0 text-[9px]">{formatMet(m.tSec)}</span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Horizon Command Palette (⌘K / Ctrl+K).
 *
 * Instant keyboard launcher for modes, Glass Cockpit Theater, Autopilot Tour,
 * ISS Cupola POV, Unified 3D Living Planet layers, SpaceX Launch Theater,
 * Mission Control Soundscape, satellites, DSN complexes, and city search.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { useMode } from '../../lib/modeStore.js';
import { useGlobeStore } from '../../lib/globeStore.js';
import { useLocation } from '../../context/LocationContext.js';
import { soundscape } from '../../lib/soundscape.js';

interface CommandItem {
  id: string;
  group: string;
  label: string;
  hint?: string;
  keywords: string;
  run: () => void;
}

export function CommandPalette({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}): JSX.Element | null {
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const setMode = useMode((s) => s.setMode);
  const { setCoordinates, setManualCity } = useLocation();
  const {
    setSelectedSat,
    setCameraMode,
    requestFlyTo,
    toggleTheaterMode,
    theaterMode,
    autopilot,
    setAutopilot,
    toggleSound,
    soundEnabled,
    toggleStarlink,
    showStarlink,
    toggleAurora,
    showAurora,
    toggleNightLights,
    showNightLights,
    toggleGlobeQuakes,
    showGlobeQuakes,
    toggleGlobeFlights,
    showGlobeFlights,
    setLaunchTheaterOpen,
  } = useGlobeStore();

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIdx(0);
      window.setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [open]);

  const commands = useMemo<CommandItem[]>(
    () => [
      {
        id: 'cupola',
        group: 'Cinematic',
        label: 'Ride on the ISS (Cupola POV Camera)',
        hint: '3D Globe',
        keywords: 'iss cupola pov ride camera space station horizon',
        run: () => {
          setMode('SPACE');
          setSelectedSat(25544);
          setCameraMode('cupola');
          window.scrollTo({ top: 0, behavior: 'smooth' });
        },
      },
      {
        id: 'theater',
        group: 'Cinematic',
        label: theaterMode ? 'Exit Fullscreen Glass-Cockpit Theater' : 'Enter Fullscreen Glass-Cockpit Theater',
        hint: 'F',
        keywords: 'fullscreen theater cockpit glass mode big globe',
        run: () => {
          setMode('SPACE');
          toggleTheaterMode();
        },
      },
      {
        id: 'autopilot',
        group: 'Cinematic',
        label: autopilot ? 'Stop Autopilot Wallboard Tour' : 'Start Autopilot Wallboard Tour',
        hint: 'Auto-fly',
        keywords: 'autopilot tour wallboard kiosk tv showcase demo',
        run: () => setAutopilot(!autopilot),
      },
      {
        id: 'launch-theater',
        group: 'Cinematic',
        label: 'Open SpaceX Launch Battle Stations Theater',
        hint: 'Simulator',
        keywords: 'spacex launch battle stations theater trajectory rocket simulation',
        run: () => {
          setMode('SPACEX');
          setLaunchTheaterOpen(true);
        },
      },
      {
        id: 'sound',
        group: 'Cinematic',
        label: soundEnabled ? 'Mute Mission Control Soundscape' : 'Enable Mission Control Soundscape',
        hint: 'Audio',
        keywords: 'sound audio ambient space drone sonar mute unmute',
        run: () => toggleSound(),
      },
      {
        id: 'mode-space',
        group: 'Modes',
        label: 'Switch to SPACE Command (3D Living Planet, DSN, Sun)',
        hint: '1',
        keywords: 'space orbit satellite globe dsn sun aurora',
        run: () => setMode('SPACE'),
      },
      {
        id: 'mode-earth',
        group: 'Modes',
        label: 'Switch to EARTH Command (Radar, ADS-B Flights, Quakes)',
        hint: '2',
        keywords: 'earth weather radar flights airspace earthquakes webcams',
        run: () => setMode('EARTH'),
      },
      {
        id: 'mode-spacex',
        group: 'Modes',
        label: 'Switch to SPACEX Flight Director (Starbase, Boosters)',
        hint: '3',
        keywords: 'spacex falcon starship starbase booster pad weather',
        run: () => setMode('SPACEX'),
      },
      {
        id: 'layer-starlink',
        group: '3D Globe Layers',
        label: `${showStarlink ? 'Hide' : 'Show'} Live 3D Starlink Swarm`,
        keywords: 'starlink swarm constellation satellites spacex',
        run: () => {
          setMode('SPACE');
          toggleStarlink();
        },
      },
      {
        id: 'layer-aurora',
        group: '3D Globe Layers',
        label: `${showAurora ? 'Hide' : 'Show'} Live NOAA OVATION Aurora Oval`,
        keywords: 'aurora borealis australis polar oval swpc',
        run: () => {
          setMode('SPACE');
          toggleAurora();
        },
      },
      {
        id: 'layer-night',
        group: '3D Globe Layers',
        label: `${showNightLights ? 'Hide' : 'Show'} NASA VIIRS Night City Lights`,
        keywords: 'night lights black marble viirs terminator cities',
        run: () => {
          setMode('SPACE');
          toggleNightLights();
        },
      },
      {
        id: 'layer-quakes',
        group: '3D Globe Layers',
        label: `${showGlobeQuakes ? 'Hide' : 'Show'} 3D Global Earthquakes Layer`,
        keywords: 'earthquakes seismic quakes usgs 3d globe',
        run: () => {
          setMode('SPACE');
          toggleGlobeQuakes();
        },
      },
      {
        id: 'layer-flights',
        group: '3D Globe Layers',
        label: `${showGlobeFlights ? 'Hide' : 'Show'} 3D Live ADS-B Flights Layer`,
        keywords: 'flights aircraft adsb planes 3d globe',
        run: () => {
          setMode('SPACE');
          toggleGlobeFlights();
        },
      },
      {
        id: 'dsn-goldstone',
        group: 'Deep Space Network',
        label: 'Fly to DSN Goldstone Complex (California)',
        hint: 'DSS-14',
        keywords: 'dsn goldstone california voyager antenna dish',
        run: () => {
          setMode('SPACE');
          requestFlyTo({ lat: 35.4267, lon: -116.89, altM: 1_200_000, label: 'DSN Goldstone' });
        },
      },
      {
        id: 'dsn-madrid',
        group: 'Deep Space Network',
        label: 'Fly to DSN Madrid Complex (Spain)',
        hint: 'DSS-63',
        keywords: 'dsn madrid spain jwst antenna dish',
        run: () => {
          setMode('SPACE');
          requestFlyTo({ lat: 40.4314, lon: -4.2481, altM: 1_200_000, label: 'DSN Madrid' });
        },
      },
      {
        id: 'dsn-canberra',
        group: 'Deep Space Network',
        label: 'Fly to DSN Canberra Complex (Australia)',
        hint: 'DSS-43',
        keywords: 'dsn canberra australia voyager 2 antenna dish',
        run: () => {
          setMode('SPACE');
          requestFlyTo({ lat: -35.4014, lon: 148.9817, altM: 1_200_000, label: 'DSN Canberra' });
        },
      },
      {
        id: 'hub-bkk',
        group: 'Mission Hubs',
        label: 'Jump Observer to Bangkok, Thailand',
        keywords: 'bangkok thailand home hub',
        run: () => setCoordinates(13.7563, 100.5018, 'Bangkok, Thailand'),
      },
      {
        id: 'hub-starbase',
        group: 'Mission Hubs',
        label: 'Jump Observer to Starbase, Texas (Boca Chica)',
        keywords: 'starbase texas boca chica starship spacex',
        run: () => {
          setCoordinates(25.9972, -97.1566, 'Starbase, Texas');
          requestFlyTo({ lat: 25.9972, lon: -97.1566, altM: 600_000, label: 'Starbase TX' });
        },
      },
      {
        id: 'hub-cape',
        group: 'Mission Hubs',
        label: 'Jump Observer to Cape Canaveral, Florida (LC-39A)',
        keywords: 'cape canaveral florida kennedy lc39a nasa spacex',
        run: () => {
          setCoordinates(28.5618, -80.5772, 'Cape Canaveral, USA');
          requestFlyTo({ lat: 28.5618, lon: -80.5772, altM: 600_000, label: 'Cape Canaveral' });
        },
      },
      {
        id: 'hub-reykjavik',
        group: 'Mission Hubs',
        label: 'Jump Observer to Reykjavik, Iceland (Aurora Belt)',
        keywords: 'reykjavik iceland aurora northern lights',
        run: () => {
          setCoordinates(64.1466, -21.9426, 'Reykjavik, Iceland');
          requestFlyTo({ lat: 64.1466, lon: -21.9426, altM: 3_500_000, label: 'Reykjavik' });
        },
      },
    ],
    [
      autopilot,
      requestFlyTo,
      setAutopilot,
      setCameraMode,
      setCoordinates,
      setLaunchTheaterOpen,
      setMode,
      setSelectedSat,
      showAurora,
      showGlobeFlights,
      showGlobeQuakes,
      showNightLights,
      showStarlink,
      soundEnabled,
      theaterMode,
      toggleAurora,
      toggleGlobeFlights,
      toggleGlobeQuakes,
      toggleNightLights,
      toggleSound,
      toggleStarlink,
      toggleTheaterMode,
    ],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    return commands.filter(
      (c) =>
        c.label.toLowerCase().includes(q) ||
        c.group.toLowerCase().includes(q) ||
        c.keywords.toLowerCase().includes(q),
    );
  }, [commands, query]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  if (!open) return null;

  const execute = (item: CommandItem): void => {
    soundscape.playLockChirp();
    item.run();
    onClose();
  };

  const handleKeyDown = (e: React.KeyboardEvent): void => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIdx((i) => (filtered.length > 0 ? (i + 1) % filtered.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((i) => (filtered.length > 0 ? (i - 1 + filtered.length) % filtered.length : 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = filtered[activeIdx];
      if (target) {
        execute(target);
      } else if (query.trim().length >= 2) {
        void setManualCity(query.trim()).then(() => onClose());
      }
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-start justify-center bg-black/70 px-3 pt-16 backdrop-blur-sm sm:pt-24"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Horizon Command Palette"
    >
      <div
        className="glass-hud w-full max-w-xl overflow-hidden rounded-2xl shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div className="flex items-center gap-2 border-b border-mission-edge/80 px-4 py-3">
          <span className="font-mono text-xs text-mission-accent">⌘</span>
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Type a command, satellite, DSN dish, or city name…"
            className="flex-1 bg-transparent font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none sm:text-sm"
          />
          <kbd className="rounded border border-mission-edge bg-mission-bg px-1.5 py-0.5 font-mono text-[10px] text-slate-500">
            ESC
          </kbd>
        </div>

        <ul className="max-h-[360px] overflow-y-auto p-2">
          {filtered.length === 0 ? (
            <li className="p-3 font-mono text-xs text-slate-400">
              Press <strong className="text-mission-accent">Enter</strong> to geocode &amp; jump to &ldquo;{query}&rdquo;
            </li>
          ) : (
            filtered.map((item, idx) => (
              <li key={item.id}>
                <button
                  type="button"
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={() => execute(item)}
                  className={`flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left font-mono text-xs transition-colors ${
                    idx === activeIdx
                      ? 'bg-mission-accent/15 text-sky-100'
                      : 'text-slate-300 hover:bg-mission-edge/40'
                  }`}
                >
                  <div className="min-w-0">
                    <span className="mr-2 rounded border border-mission-edge bg-mission-bg/80 px-1.5 py-0.5 text-[9px] uppercase text-slate-400">
                      {item.group}
                    </span>
                    <span className="truncate">{item.label}</span>
                  </div>
                  {item.hint ? (
                    <span className="shrink-0 text-[10px] text-mission-accent">{item.hint}</span>
                  ) : null}
                </button>
              </li>
            ))
          )}
        </ul>

        <div className="flex items-center justify-between border-t border-mission-edge/70 bg-mission-bg/60 px-4 py-1.5 font-mono text-[10px] text-slate-500">
          <span>↑↓ Navigate · ↵ Run · Type any city to search</span>
          <span>Horizon Command</span>
        </div>
      </div>
    </div>
  );
}

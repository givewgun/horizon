import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Space Grotesk"', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'Monaco', 'Consolas', 'monospace'],
      },
      colors: {
        mission: {
          bg: '#040710',
          panel: '#0b1120',
          edge: '#1b263b',
          accent: '#38bdf8',
          warn: '#f59e0b',
          danger: '#ef4444',
          live: '#22c55e',
          realtime: '#3b82f6',
          snapshot: '#64748b',
        },
      },
      keyframes: {
        'hud-pulse': {
          '0%, 100%': { opacity: '0.45' },
          '50%': { opacity: '1' },
        },
        'beam-flow': {
          '0%': { strokeDashoffset: '48' },
          '100%': { strokeDashoffset: '0' },
        },
      },
      animation: {
        'hud-pulse': 'hud-pulse 2.4s ease-in-out infinite',
        'beam-flow': 'beam-flow 1.6s linear infinite',
      },
    },
  },
  plugins: [],
};

export default config;

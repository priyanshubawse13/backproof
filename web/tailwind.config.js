/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"IBM Plex Sans"', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['"IBM Plex Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      colors: {
        // "Bench" palette: cool drafting paper, navy ink, ledger green/red.
        paper: { DEFAULT: '#EEF1F5', raised: '#F7F9FB', sunk: '#E3E8EE', line: '#CDD5DF', grid: '#DCE2EA' },
        ink: { DEFAULT: '#14213D', soft: '#3A4A66', mute: '#66748C', faint: '#8F9AAD' },
        signal: { DEFAULT: '#2346D8', hover: '#1A37B3', tint: '#E1E7FB' },
        gain: { DEFAULT: '#0B7A55', tint: '#DDF1E8' },
        loss: { DEFAULT: '#C4372F', tint: '#F8E1DF' },
        caution: { DEFAULT: '#9A6400', tint: '#F6EBD3' },
      },
      fontSize: {
        // Modular scale (1.25) from a 14px base.
        xs: ['11.5px', '16px'], sm: ['13px', '19px'], base: ['14px', '21px'], md: ['16px', '24px'],
        lg: ['20px', '28px'], xl: ['25px', '32px'], '2xl': ['31px', '38px'],
      },
      borderRadius: { DEFAULT: '5px', sm: '3px', md: '6px' },
    },
  },
  plugins: [],
};

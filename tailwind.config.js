/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    './public/**/*.html',
    './public/**/*.js',
    './src/**/*.js',
  ],
  theme: {
    extend: {
      colors: {
        obsidian: {
          950: '#080a0f',
          900: '#0d1017',
          850: '#121620',
          800: '#181e2c',
          700: '#232b3d',
          600: '#323d56',
        },
        accent: {
          DEFAULT: '#38bdf8',
          glow: '#0ea5e9',
          warm: '#f59e0b',
        },
      },
      fontFamily: {
        sans: [
          'Inter',
          '-apple-system',
          'BlinkMacSystemFont',
          '"SF Pro Display"',
          '"Segoe UI"',
          'Roboto',
          'sans-serif',
        ],
      },
      boxShadow: {
        glass: '0 8px 32px rgba(0, 0, 0, 0.45)',
        glow: '0 0 40px -10px rgba(56, 189, 248, 0.35)',
      },
    },
  },
  plugins: [],
};

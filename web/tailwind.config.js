/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        surface: {
          950: '#090d16',
          900: '#0f1624',
          800: '#162033',
          700: '#1e2c44',
        },
      },
    },
  },
  plugins: [],
};

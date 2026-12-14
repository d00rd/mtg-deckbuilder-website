const accent = {
  50: '#f2f8fb',
  100: '#e3eff5',
  200: '#cde2ec',
  300: '#b1ccd8',
  400: '#a0bfce',
  500: '#91adbc',
  600: '#6f8d9d',
  700: '#557280',
  800: '#3c5260',
  900: '#2a3a45',
  950: '#18232b'
};

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      borderRadius: {
        DEFAULT: '4px',
        md: '4px',
        lg: '6px',
        xl: '8px',
        '2xl': '8px',
        '3xl': '10px'
      },
      colors: {
        slate: {
          50: '#f6f9fa',
          100: '#edf2f4',
          200: '#d3dce1',
          300: '#b4c1c9',
          400: '#9aa8b1',
          500: '#74838d',
          600: '#4d5b66',
          700: '#2b3844',
          800: '#1c2833',
          900: '#141d26',
          950: '#0d141b'
        },
        amber: accent,
        violet: accent,
        sky: accent,
        emerald: {
          200: '#bfe8d3',
          300: '#8fd6b2',
          400: '#5fc08f',
          500: '#3aa772',
          600: '#2c8a5c'
        },
        rose: {
          200: '#f6c4cb',
          300: '#f0959f',
          400: '#e66e7c',
          500: '#d9485a',
          600: '#b9344a'
        }
      }
    }
  },
  plugins: []
};

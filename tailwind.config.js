/** @type {import('tailwindcss').Config} */
// Every theme color is a CSS variable (RGB channels) defined in index.css for the dark
// and light themes, so the whole interface switches palette without rebuilding classes.
const rgb = (name) => `rgb(var(--nx-${name}) / <alpha-value>)`

const shades = (prefix, list) => Object.fromEntries(list.map((shade) => [shade, rgb(`${prefix}-${shade}`)]))

module.exports = {
  content: ['./src/renderer/index.html', './src/renderer/src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        base: rgb('base'),
        panel: rgb('panel'),
        card: rgb('card'),
        cardhi: rgb('cardhi'),
        overlay: rgb('overlay'),
        accent: {
          DEFAULT: rgb('accent'),
          soft: rgb('accent-soft'),
          dim: rgb('accent-dim')
        },
        accent2: {
          DEFAULT: rgb('accent2'),
          dim: rgb('accent2-dim')
        },
        ink: {
          DEFAULT: rgb('ink'),
          soft: rgb('ink-soft'),
          muted: rgb('ink-muted'),
          faint: rgb('ink-faint')
        },
        'on-accent': rgb('on-accent'),
        log: rgb('log'),
        toast: {
          success: rgb('toast-success'),
          error: rgb('toast-error'),
          warn: rgb('toast-warn'),
          info: rgb('toast-info')
        },
        line: 'rgb(var(--nx-line-rgb) / calc(var(--nx-line-a) * <alpha-value>))',
        linehi: 'rgb(var(--nx-linehi-rgb) / calc(var(--nx-linehi-a) * <alpha-value>))',
        rose: shades('rose', [50, 100, 200, 300, 400, 500, 600]),
        emerald: shades('emerald', [50, 100, 200, 300, 400, 500, 600]),
        amber: shades('amber', [50, 100, 200, 300, 400, 500, 600])
      },
      fontFamily: {
        sans: ['Inter', 'Segoe UI Variable', 'Segoe UI', 'system-ui', 'sans-serif'],
        mono: ['JetBrains Mono', 'Cascadia Code', 'Consolas', 'monospace']
      },
      keyframes: {
        fadeIn: { '0%': { opacity: '0', transform: 'translateY(4px)' }, '100%': { opacity: '1', transform: 'translateY(0)' } },
        slideIn: { '0%': { opacity: '0', transform: 'translateX(16px)' }, '100%': { opacity: '1', transform: 'translateX(0)' } },
        pulseSoft: { '0%, 100%': { opacity: '1' }, '50%': { opacity: '0.45' } }
      },
      animation: {
        fadeIn: 'fadeIn 0.22s ease-out both',
        slideIn: 'slideIn 0.22s ease-out both',
        pulseSoft: 'pulseSoft 1.8s ease-in-out infinite'
      }
    }
  },
  plugins: []
}

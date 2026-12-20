/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./src/renderer/index.html', './src/renderer/src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // Thème noir sobre : surfaces neutres (sans dominante bleue), accent gris clair.
        base: '#0A0A0B',
        panel: '#111113',
        card: '#161618',
        cardhi: '#1D1D20',
        accent: {
          DEFAULT: '#D4D4D8',
          soft: '#FAFAFA',
          dim: 'rgba(212, 212, 216, 0.14)'
        },
        accent2: {
          DEFAULT: '#A1A1AA',
          dim: 'rgba(161, 161, 170, 0.14)'
        },
        ink: {
          DEFAULT: '#FAFAFA',
          soft: '#D4D4D8',
          muted: '#98989F',
          faint: '#7A7A82'
        },
        // Texte sombre posé sur l’accent clair (boutons primaires, cases cochées, bascules).
        'on-accent': '#0A0A0B',
        // Fond des consoles de journaux.
        log: '#08080A',
        toast: {
          success: '#0E1512',
          error: '#171012',
          warn: '#16130D',
          info: '#141416'
        },
        line: 'rgba(255, 255, 255, 0.08)',
        linehi: 'rgba(255, 255, 255, 0.16)'
      },
      fontFamily: {
        sans: ['Inter', 'Segoe UI Variable', 'Segoe UI', 'system-ui', 'sans-serif'],
        mono: ['JetBrains Mono', 'Cascadia Code', 'Consolas', 'monospace']
      },
      boxShadow: {
        glow: '0 0 0 1px rgba(255,255,255,0.16), 0 8px 30px rgba(0,0,0,0.5)',
        card: '0 1px 0 rgba(255,255,255,0.03) inset, 0 10px 28px rgba(0,0,0,0.32)'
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

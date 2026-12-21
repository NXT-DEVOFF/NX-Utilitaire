/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./src/renderer/index.html', './src/renderer/src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // Thème noir sobre : fond noir pur, surfaces à peine relevées, accent gris clair, aucun dégradé.
        base: '#000000',
        panel: '#060607',
        card: '#0B0B0D',
        cardhi: '#121214',
        accent: {
          DEFAULT: '#D4D4D8',
          soft: '#FAFAFA',
          dim: 'rgba(212, 212, 216, 0.12)'
        },
        accent2: {
          DEFAULT: '#A1A1AA',
          dim: 'rgba(161, 161, 170, 0.12)'
        },
        ink: {
          DEFAULT: '#FAFAFA',
          soft: '#D4D4D8',
          muted: '#98989F',
          faint: '#7A7A82'
        },
        // Texte sombre posé sur l’accent clair (boutons primaires, cases cochées, bascules).
        'on-accent': '#000000',
        // Fond des consoles de journaux.
        log: '#030304',
        toast: {
          success: '#0A100D',
          error: '#120C0D',
          warn: '#110F0A',
          info: '#0C0C0E'
        },
        line: 'rgba(255, 255, 255, 0.08)',
        linehi: 'rgba(255, 255, 255, 0.16)'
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

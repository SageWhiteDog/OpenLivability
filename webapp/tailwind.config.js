export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: [
          '-apple-system',
          'BlinkMacSystemFont',
          '"SF Pro Display"',
          '"SF Pro Text"',
          '"PingFang SC"',
          '"Hiragino Sans GB"',
          '"Microsoft YaHei"',
          'sans-serif',
        ],
        mono: ['"SF Mono"', '"JetBrains Mono"', 'Menlo', 'ui-monospace', 'monospace'],
      },
      colors: {
        appleBg: '#F5F4F0',
        appleText: '#1D1D1F',
        appleMuted: '#6E6E73',
        appleBlue: '#007AFF',
        appleGreen: '#248A3D',
        appleEmerald: '#34C759',
        appleAmber: '#FF9500',
      },
    },
  },
  plugins: [],
};

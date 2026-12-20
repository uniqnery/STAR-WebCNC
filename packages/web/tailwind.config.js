// gray·blue는 CSS 변수로 둔다. 기본값(index.css :root)은 Tailwind 원래 색과 같아서
// 라이트·다크는 그대로이고, 바이올렛 모드만 변수를 바꿔 전체 색을 한 번에 옮긴다.
const shades = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];
const variableScale = (name) =>
  Object.fromEntries(shades.map((shade) => [shade, `rgb(var(--${name}-${shade}) / <alpha-value>)`]));

/** @type {import('tailwindcss').Config} */
export default {
  // The signed-in account selects the document theme.
  darkMode: 'class',
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        gray: variableScale('gray'),
        blue: variableScale('blue'),
        // Status Colors
        'status-run': '#22c55e',      // Green - Running
        'status-stop': '#f59e0b',     // Amber - Stopped
        'status-alarm': '#ef4444',    // Red - Alarm
        'status-offline': '#6b7280',  // Gray - Offline
        // Brand Colors
        'primary': '#2563eb',
        'secondary': '#64748b',
      },
    },
  },
  plugins: [],
}

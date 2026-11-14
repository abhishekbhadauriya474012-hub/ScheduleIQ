/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./index.html", "./src/**/*.{js,jsx,ts,tsx}"],
  theme: {
    extend: {
      colors: {
        obsidian: "#06070A",
        surface: { DEFAULT: "#0D1017", hover: "#141923", active: "#1E2533" },
        border: { subtle: "rgba(255, 255, 255, 0.08)", DEFAULT: "rgba(255, 255, 255, 0.12)" },
        brand: { blue: "#2563EB", indigo: "#4F46E5", cyan: "#06B6D4" },
      },
      fontFamily: { sans: ["Inter", "system-ui", "sans-serif"] },
    },
  },
  plugins: [],
};

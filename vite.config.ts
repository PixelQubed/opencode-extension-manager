import { gui } from "@opencode/plugin/gui/vite"
import { defineConfig } from "vite"

// Builds dist/gui-experimental.cjs from src/gui.tsx: one CommonJS file, with the modules the app provides kept external.
export default defineConfig({ plugins: [gui()] })

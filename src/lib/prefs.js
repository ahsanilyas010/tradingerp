// One person's own settings (My settings). Saved with their membership, so they follow the person to any device and
// never change what a colleague sees. Everything is optional; an unknown or old value falls back to the default.
import { THEMES } from "./theme.js";

export const TEXT_SIZES = { normal: ["Normal", 1], large: ["Large", 1.12], larger: ["Larger", 1.25] };
export const LOOKS = Object.keys(THEMES).filter(k => k !== "founder");

export function readPrefs(raw, edition) {
  const p = raw && typeof raw === "object" ? raw : {};
  return {
    theme: LOOKS.includes(p.theme) ? p.theme : edition,
    zoom: (TEXT_SIZES[p.size] || TEXT_SIZES.normal)[1],
    size: TEXT_SIZES[p.size] ? p.size : "normal",
    start: typeof p.start === "string" && /^[\w-]+$/.test(p.start) ? p.start : "dashboard",
    hidden: Array.isArray(p.hidden) ? p.hidden.filter(x => typeof x === "string") : [],
  };
}
// The start page must always be reachable, and people must be able to find their way back to these settings.
export const canHide = id => id !== "dashboard" && id !== "my-settings";

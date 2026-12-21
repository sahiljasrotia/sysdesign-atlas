import type { ExplainerSpec, VoiceTrack } from "./engine";

export interface ExplainerEntry {
  /** rounded length, shown on buttons before the script has loaded */
  minutes: number;
  load: () => Promise<{ default: ExplainerSpec }>;
  /** pre-generated voice-over (scripts/voice-explainer.mts); without it the player uses the device's voice */
  voice?: () => Promise<{ default: VoiceTrack }>;
}

/** Animated explainer videos, keyed by "<track>/<slug>". Scripts are code-split and load on demand. */
export const EXPLAINERS: Record<string, ExplainerEntry> = {
  "hld/url-shortener": {
    minutes: 6,
    load: () => import("./scripts/url-shortener"),
    voice: () => import("./voice/hld--url-shortener.json"),
  },
};

/** Server-side settings read from environment variables. */
import { DEFAULT_PROMPT_SECONDS } from "../lib/game/scoring.js";

/** Seconds per prompt (env PROMPT_SECONDS, clamped 5–120). */
export function promptSeconds(): number {
  const raw = Number(process.env.PROMPT_SECONDS);
  if (!Number.isFinite(raw) || raw <= 0) return DEFAULT_PROMPT_SECONDS;
  return Math.min(120, Math.max(5, Math.round(raw)));
}

/**
 * A submission that reaches the server up to this long after the deadline still
 * counts: it was sent before time ran out but spent a moment on the network.
 */
export const SUBMIT_GRACE_MS = 1500;

/** Longest answer text we will look at. */
export const MAX_ANSWER_LENGTH = 100;

/** True when running as a real (shared, multi-instance) Vercel deployment. */
export function isDeployed(): boolean {
  return process.env.VERCEL_ENV === "production" || process.env.VERCEL_ENV === "preview";
}

/**
 * Autocorrect: fuzzy "Did you mean …?" suggestions for misspelled answers, plus
 * the AI judge's spelling fixes. OFF by default (answers must be typed exactly,
 * or as a listed alias; case, punctuation and "the/saint/king…" still don't
 * matter). Turn it back on with AUTOCORRECT=on, or flip the default here.
 */
const AUTOCORRECT_DEFAULT = false;

export function autocorrectEnabled(): boolean {
  const v = (process.env.AUTOCORRECT ?? "").trim().toLowerCase();
  if (["on", "true", "1", "yes"].includes(v)) return true;
  if (["off", "false", "0", "no"].includes(v)) return false;
  return AUTOCORRECT_DEFAULT;
}

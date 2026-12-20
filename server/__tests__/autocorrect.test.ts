/** Autocorrect OFF (AUTOCORRECT=off): answers must be typed exactly, or as a listed alias. It is ON by default. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AnswerResponse } from "../../lib/game/api-types";
import type { LiveAnswerResponse, LiveHostResponse, LiveJoinResponse } from "../../lib/game/live-types";
import { allPrompts, getPrompt, matchPrompt } from "../bank";
import { autocorrectEnabled } from "../config";
import type { JudgeClient, JudgeDeps, Verdict } from "../judge";
import { MemoryJudgeStore } from "../judge-store";
import { createLiveHandler } from "../live";
import type { Broadcaster } from "../live-broadcast";
import { MemoryLiveStore } from "../live-store";
import { MESSAGES, createPracticeHandler } from "../practice";
import { signToken } from "../tokens";

const T0 = Date.parse("2026-11-20T20:00:00Z");
const open = allPrompts().find((p) => !p.closed_set)!;

/** A one-letter-dropped spelling that autocorrect WOULD fix. */
function typoFor(promptId: string): { typo: string; canonical: string } {
  const p = getPrompt(promptId)!;
  for (const a of p.answers) {
    if (a.generic_for || a.canonical.length < 6) continue;
    const typo = a.canonical.slice(0, 2) + a.canonical.slice(3);
    const m = matchPrompt(p, typo, { fuzzy: true });
    if (m.kind === "fuzzy" && m.answer.canonical === a.canonical) return { typo, canonical: a.canonical };
  }
  throw new Error(`no typo-able answer for ${promptId}`);
}

function aliasFor(promptId: string): { alias: string; canonical: string } {
  const p = getPrompt(promptId)!;
  for (const a of p.answers) {
    for (const alias of a.aliases) {
      const m = matchPrompt(p, alias);
      if (m.kind === "exact" && m.answer.canonical === a.canonical) return { alias, canonical: a.canonical };
    }
  }
  throw new Error(`no alias for ${promptId}`);
}

function judgeDeps(verdict: () => Verdict): JudgeDeps {
  const store = new MemoryJudgeStore();
  const client: JudgeClient = { judge: async () => verdict() };
  return { config: () => ({ enabled: true, model: "test-model", perPrompt: 3, perDay: 1000 }), store: () => store, client: () => client, now: () => T0 };
}

async function call<T>(handler: (r: Request) => Promise<Response>, body: unknown): Promise<T> {
  const res = await handler(new Request("http://test/api", { method: "POST", body: JSON.stringify(body) }));
  return (await res.json()) as T;
}

function practice(verdict?: () => Verdict) {
  const handler = createPracticeHandler({ now: () => T0, random: Math.random, ...(verdict ? { judge: judgeDeps(verdict) } : {}) });
  const promptToken = signToken({ k: "practice-prompt", pid: open.id, i: 0, dl: T0 + 25_000 });
  return (text: string, confirm?: boolean) => call<AnswerResponse>(handler, { action: "answer", promptToken, text, confirm });
}

beforeEach(() => {
  vi.stubEnv("AUTOCORRECT", "off");
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("autocorrect switch", () => {
  it("is on unless AUTOCORRECT turns it off", () => {
    vi.stubEnv("AUTOCORRECT", "");
    expect(autocorrectEnabled()).toBe(true);
    vi.stubEnv("AUTOCORRECT", "on");
    expect(autocorrectEnabled()).toBe(true);
    vi.stubEnv("AUTOCORRECT", "off");
    expect(autocorrectEnabled()).toBe(false);
  });

  it("a misspelling is no match; exact spellings (any case/punctuation) and aliases still match", () => {
    const { typo, canonical } = typoFor(open.id);
    expect(matchPrompt(open, typo).kind).toBe("no_match");
    expect(matchPrompt(open, `  ${canonical.toUpperCase()}!`)).toMatchObject({ kind: "exact", answer: { canonical } });
    const { alias, canonical: aliased } = aliasFor(open.id);
    expect(matchPrompt(open, alias)).toMatchObject({ kind: "exact", answer: { canonical: aliased } });
  });
});

describe("game modes with autocorrect off", () => {
  it("Practice: a typo is rejected, never offered, even when the player sends confirm", async () => {
    const answer = practice();
    const { typo, canonical } = typoFor(open.id);
    expect(await answer(typo)).toEqual({ status: "rejected", message: MESSAGES.rejected });
    expect(await answer(typo, true)).toEqual({ status: "rejected", message: MESSAGES.rejected });
    expect(await answer(canonical)).toMatchObject({ status: "accepted", answer: { canonical } });
  });

  it("Practice: the AI judge can't fill in a different spelling or a bank answer", async () => {
    expect(await practice(() => ({ valid: true, canonical: "Zz Testpersson", reference: "Genesis 1:1", reason: "t" }))("zz testperson", true)).toMatchObject({ status: "rejected" });
    const target = open.answers.find((a) => !a.generic_for)!.canonical;
    expect(await practice(() => ({ valid: true, canonical: target, reference: "Genesis 1:1", reason: "t" }))("qqq wrongly spelled", true)).toMatchObject({ status: "rejected" });
    // Spelled exactly as typed: the judge's ruling still counts.
    expect(await practice(() => ({ valid: true, canonical: "Zz Testperson", reference: "Genesis 1:1", reason: "t" }))("zz testperson")).toMatchObject({ status: "accepted" });
  });

  it("Live: the host can switch it on and off mid-question, for that room only", async () => {
    const store = new MemoryLiveStore();
    const broadcaster: Broadcaster = { realtimeFor: () => null, send: async () => {} };
    // The judge always "recognises" a different spelling, so it must follow the switch too.
    const judge = judgeDeps(() => ({ valid: true, canonical: "Zz Testpersson", reference: "Genesis 1:1", reason: "t" }));
    const handler = createLiveHandler({ now: () => T0, random: Math.random, store: () => store, broadcaster: () => broadcaster, sleep: async () => {}, judge });
    const start = async () => {
      let room = await call<LiveHostResponse>(handler, { action: "create" });
      const host = (op: string, extra = {}) => call<LiveHostResponse>(handler, { action: "host", hostToken: room.hostToken, op, ...extra });
      while (getPrompt(room.host.prompts[0]!.id)!.closed_set) room = await host("swap", { index: 0 });
      const ann = await call<LiveJoinResponse>(handler, { action: "join", code: room.snapshot.code, nickname: "Ann" });
      await call(handler, { action: "join", code: room.snapshot.code, nickname: "Bo" });
      await host("start");
      const answer = (text: string, confirm?: boolean) => call<LiveAnswerResponse>(handler, { action: "answer", playerToken: ann.playerToken, index: 0, text, confirm });
      return { room, host, answer, ...typoFor(room.host.prompts[0]!.id) };
    };
    const a = await start();
    const b = await start();
    expect(a.room.host.autocorrect).toBe(false); // follows the app's default until touched

    expect((await a.host("autocorrect", { on: true })).host.autocorrect).toBe(true);
    expect(await a.answer(a.typo)).toEqual({ status: "confirm", suggestion: a.canonical });
    expect(await a.answer("zz testperson")).toEqual({ status: "confirm", suggestion: "Zz Testpersson" });
    expect(await b.answer(b.typo)).toMatchObject({ status: "rejected" }); // the other room is untouched

    // Off again while "Did you mean …?" is showing: confirming it no longer counts.
    expect((await a.host("autocorrect", { on: false })).host.autocorrect).toBe(false);
    expect(await a.answer(a.typo, true)).toMatchObject({ status: "rejected" });
    expect(await a.answer("zz testperson", true)).toMatchObject({ status: "rejected" });

    // The host's "off" also beats an app default of on.
    vi.stubEnv("AUTOCORRECT", "on");
    expect(await a.answer(a.typo)).toMatchObject({ status: "rejected" });
    expect(await b.answer(b.typo)).toEqual({ status: "confirm", suggestion: b.canonical });
  });

  it("Live: a typo is rejected; the exact answer locks", async () => {
    const clock = { t: T0 };
    const store = new MemoryLiveStore();
    const broadcaster: Broadcaster = { realtimeFor: () => null, send: async () => {} };
    const handler = createLiveHandler({ now: () => clock.t, random: Math.random, store: () => store, broadcaster: () => broadcaster, sleep: async (ms) => void (clock.t += ms) });
    const room = await call<LiveHostResponse>(handler, { action: "create" });
    const ann = await call<LiveJoinResponse>(handler, { action: "join", code: room.snapshot.code, nickname: "Ann" });
    await call(handler, { action: "join", code: room.snapshot.code, nickname: "Bo" });
    await call(handler, { action: "host", hostToken: room.hostToken, op: "start" });
    const answer = (text: string, confirm?: boolean) => call<LiveAnswerResponse>(handler, { action: "answer", playerToken: ann.playerToken, index: 0, text, confirm });
    const { typo, canonical } = typoFor(room.host.prompts[0]!.id);
    expect(await answer(typo, true)).toMatchObject({ status: "rejected" });
    expect(await answer(canonical)).toEqual({ status: "locked", index: 0, canonical });
  });
});

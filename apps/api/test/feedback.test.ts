import { describe, expect, it } from "vitest";
import { addOption, offeredOptions, pickRound, toOptions, type ResponseLike } from "../src/feedback/feedback.rules";

const now = new Date("2026-12-22T12:00:00Z");
const ago = (hours: number) => new Date(now.getTime() - hours * 3_600_000);
const stars = { id: "s", kind: "stars", allowClose: true };
const choice = { id: "c", kind: "choice", allowClose: false };
const seen = (requestId: string, over: Partial<ResponseLike> = {}): ResponseLike => ({ requestId, shownAt: ago(1), skips: 0, skippedAt: null, answeredAt: null, ...over });

describe("which feedback pop-up to show", () => {
  it("shows the question with choices before the rating", () => {
    expect(pickRound([stars, choice], [], now)?.id).toBe("c");
  });
  it("keeps the rating and the question a day apart", () => {
    expect(pickRound([stars, choice], [seen("c", { answeredAt: ago(1) })], now)).toBeNull();
    expect(pickRound([stars, choice], [seen("c", { shownAt: ago(30), answeredAt: ago(30) })], now)?.id).toBe("s");
    expect(pickRound([choice], [seen("s")], now)).toBeNull();
  });
  it("brings an unanswered question back on the next open", () => {
    expect(pickRound([choice], [seen("c")], now)?.id).toBe("c");
  });
  it("asks once more a day after closing, then stops", () => {
    expect(pickRound([stars], [seen("s", { skips: 1, skippedAt: ago(2) })], now)).toBeNull();
    expect(pickRound([stars], [seen("s", { skips: 1, skippedAt: ago(25) })], now)?.id).toBe("s");
    expect(pickRound([stars], [seen("s", { skips: 2, skippedAt: ago(99) })], now)).toBeNull();
  });
  it("asks people who closed it again once the close button is off", () => {
    expect(pickRound([choice], [seen("c", { skips: 2, skippedAt: ago(1) })], now)?.id).toBe("c");
  });
});

describe("choices", () => {
  it("gives ids, refuses repeats and adds Other last", () => {
    const options = toOptions(["TikTok", " A friend "])!;
    expect(options).toEqual([
      { id: "o1", label: "TikTok" },
      { id: "o2", label: "A friend" },
    ]);
    expect(toOptions(["TikTok", "tiktok"])).toBeNull();
    expect(addOption(options, "Facebook")!.at(-1)).toEqual({ id: "o3", label: "Facebook" });
    expect(offeredOptions({ kind: "choice", options, allowOther: true }).map((o) => o.id)).toEqual(["o1", "o2", "other"]);
    expect(offeredOptions({ kind: "stars", options: null, allowOther: true })).toEqual([]);
  });
});

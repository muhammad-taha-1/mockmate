import type { TextStreamData } from "@livekit/components-react";
import { describe, expect, it } from "vitest";
import { MAX_CAPTION_CHARS, tail, toCaptionLines } from "./captions";

const ME = "user_1";
const AGENT = "agent-AJ_x";

function stream(identity: string, text: string, attributes: Record<string, string> = {}, id = "s1"): TextStreamData {
  return {
    text,
    participantInfo: { identity },
    streamInfo: { id, timestamp: 0, topic: "lk.transcription", attributes } as TextStreamData["streamInfo"],
  };
}

describe("toCaptionLines", () => {
  it("labels speakers and keys lines by segment id", () => {
    const lines = toCaptionLines(
      [
        stream(AGENT, "Tell me about yourself.", { "lk.segment_id": "seg_a" }, "stream_1"),
        stream(ME, "I build voice apps", { "lk.segment_id": "seg_b", "lk.transcription_final": "true" }, "stream_9"),
      ],
      ME,
    );
    expect(lines).toEqual([
      { id: "seg_a", speaker: "interviewer", text: "Tell me about yourself.", final: true },
      { id: "seg_b", speaker: "you", text: "I build voice apps", final: true },
    ]);
  });

  it("marks your interim words as not final, but never the interviewer's", () => {
    const [mine, theirs] = toCaptionLines(
      [
        stream(ME, "I used post", { "lk.transcription_final": "false" }),
        stream(AGENT, "Go on.", { "lk.transcription_final": "false" }),
      ],
      ME,
    );
    expect(mine.final).toBe(false);
    expect(theirs.final).toBe(true);
  });

  it("keeps only the last lines and skips empty ones", () => {
    // Speakers alternate once the empty piece is skipped, so nothing merges
    const streams = [
      stream(AGENT, "one", {}, "s0"),
      stream(ME, "  ", {}, "s1"),
      stream(ME, "two", {}, "s2"),
      stream(AGENT, "three", {}, "s3"),
      stream(ME, "four", {}, "s4"),
    ];
    expect(toCaptionLines(streams, ME).map((line) => line.text)).toEqual(["two", "three", "four"]);
    expect(toCaptionLines(streams, ME, 1).map((line) => line.text)).toEqual(["four"]);
  });

  it("joins consecutive pieces from one speaker into a single line", () => {
    const final = { "lk.transcription_final": "true" };
    const lines = toCaptionLines(
      [
        stream(AGENT, "Tell me about a project.", { "lk.segment_id": "a" }),
        stream(ME, "I picked Postgres for TitanVoice", { ...final, "lk.segment_id": "b" }),
        stream(ME, "was", { ...final, "lk.segment_id": "c" }),
        stream(ME, "that we needed", { "lk.transcription_final": "false", "lk.segment_id": "d" }),
      ],
      ME,
    );
    expect(lines).toHaveLength(2);
    // Keyed by its first piece, so the line doesn't remount as pieces arrive
    expect(lines[1]).toEqual({
      id: "b",
      speaker: "you",
      text: "I picked Postgres for TitanVoice was that we needed",
      final: false, // its last piece is still interim
    });
  });

  it("trims a long merged line to its most recent words", () => {
    const pieces = Array.from({ length: 40 }, (_, i) => stream(ME, `word${i}`, {}, `s${i}`));
    const [line] = toCaptionLines(pieces, ME);
    expect(line.text.startsWith("…")).toBe(true);
    expect(line.text.endsWith("word39")).toBe(true);
  });

  it("falls back to the stream id when there's no segment id", () => {
    expect(toCaptionLines([stream(AGENT, "Hi", {}, "stream_7")], ME)[0].id).toBe("stream_7");
  });
});

describe("tail", () => {
  it("leaves short text alone", () => {
    expect(tail("Hello there.", 20)).toBe("Hello there.");
  });

  it("keeps the end of long text, starting at a whole word", () => {
    expect(tail("the quick brown fox jumps", 12)).toBe("…fox jumps");
  });

  it("caps captions at the configured length", () => {
    const long = "word ".repeat(100).trim();
    expect(tail(long, MAX_CAPTION_CHARS).length).toBeLessThanOrEqual(MAX_CAPTION_CHARS + 1);
  });
});

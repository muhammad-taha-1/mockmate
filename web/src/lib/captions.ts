import type { TextStreamData } from "@livekit/components-react";

/**
 * Live captions: turning LiveKit's transcription streams into caption lines.
 *
 * The agent publishes two kinds of text on the room's "lk.transcription" topic:
 *
 * - The interviewer's words, released in step with its voice, so a caption
 *   never runs ahead of what you've heard.
 * - Your words, as Deepgram recognises them. These arrive as *interim*
 *   results first, which keep changing while you speak ("I used post" →
 *   "I used Postgres for"), then a *final* result that won't change. The
 *   stream's `lk.transcription_final` attribute says which one it is.
 *
 * Every update for one stretch of speech shares an `lk.segment_id`, and
 * LiveKit's hook merges them into one entry in order of first arrival.
 */

export type CaptionLine = {
  id: string;
  speaker: "you" | "interviewer";
  text: string;
  /** False while Deepgram may still revise it: shown greyed out */
  final: boolean;
};

/** Lines on screen at once, like video-call captions */
export const VISIBLE_CAPTION_LINES = 3;
/** A long reply shows only its most recent words */
export const MAX_CAPTION_CHARS = 160;

const SEGMENT_ID = "lk.segment_id";
const TRANSCRIPTION_FINAL = "lk.transcription_final";

export function toCaptionLines(
  streams: TextStreamData[],
  localIdentity: string,
  limit = VISIBLE_CAPTION_LINES,
): CaptionLine[] {
  const lines: CaptionLine[] = [];
  for (const stream of streams) {
    const text = stream.text.trim();
    if (!text) continue;
    const attributes = stream.streamInfo.attributes ?? {};
    const speaker = stream.participantInfo.identity === localIdentity ? "you" : "interviewer";
    // Only your words get revised. The interviewer's text is what it's saying.
    const final = speaker === "interviewer" || attributes[TRANSCRIPTION_FINAL] !== "false";

    // Deepgram finalises speech in short pieces ("...for TitanVoice" / "was" /
    // "that we needed..."). Consecutive pieces from one speaker read as one
    // line, the way video-call captions show them.
    const previous = lines.at(-1);
    if (previous?.speaker === speaker) {
      previous.text = `${previous.text} ${text}`;
      previous.final &&= final;
      continue;
    }
    // The segment id stays the same across interim updates; the stream id doesn't
    lines.push({ id: attributes[SEGMENT_ID] ?? stream.streamInfo.id, speaker, text, final });
  }
  return lines.slice(-limit).map((line) => ({ ...line, text: tail(line.text, MAX_CAPTION_CHARS) }));
}

/** The last `max` characters, cut at a word boundary: "…and that's why we chose Postgres." */
export function tail(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(-max);
  const space = cut.indexOf(" ");
  return `…${space === -1 ? cut : cut.slice(space + 1)}`;
}

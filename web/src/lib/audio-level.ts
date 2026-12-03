// Turns raw microphone samples into a 0–1 number for a level meter. Pure
// functions (no Web Audio here) so they can be unit-tested in Node.

/**
 * Root mean square of a block of samples (each -1..1): the "average
 * loudness" of the block. A plain average would be ~0, since a sound wave
 * swings above and below zero equally; squaring first makes every swing count.
 */
export function rms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sumOfSquares = 0;
  for (const sample of samples) {
    sumOfSquares += sample * sample;
  }
  return Math.sqrt(sumOfSquares / samples.length);
}

/** Below this the meter reads 0. A quiet room sits around -60 to -50 dBFS. */
export const METER_FLOOR_DB = -60;

/**
 * Maps an RMS value to 0–1 on a decibel scale.
 *
 * Ears hear loudness logarithmically: a whisper and a shout differ by ~1000x
 * in amplitude. A linear meter would sit near 0 for normal speech and only
 * jump for shouting. Converting to decibels (dBFS: 0 is the loudest a
 * digital signal can be) and spreading METER_FLOOR_DB..0 across the bar makes
 * normal speech land in the middle of it.
 */
export function levelFromRms(value: number, floorDb = METER_FLOOR_DB): number {
  if (value <= 0) return 0;
  const db = 20 * Math.log10(value);
  return Math.min(1, Math.max(0, (db - floorDb) / -floorDb));
}

/**
 * Smooths the meter between animation frames: it jumps up quickly when you
 * speak (attack) and falls back slowly (release), like a hardware VU meter.
 * Without this the bar flickers on every frame.
 */
export function smoothLevel(previous: number, next: number, attack = 0.6, release = 0.12): number {
  const rate = next > previous ? attack : release;
  return previous + (next - previous) * rate;
}

/** Level that counts as "we heard you speak" (about -36 dBFS, above room noise) */
export const SPEECH_LEVEL = 0.4;

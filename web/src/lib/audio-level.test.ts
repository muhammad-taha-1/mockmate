import { describe, expect, it } from "vitest";
import { levelFromRms, rms, smoothLevel, SPEECH_LEVEL } from "./audio-level";

/** One block of a sine wave at the given peak amplitude */
function sine(amplitude: number, length = 1024): Float32Array {
  return Float32Array.from({ length }, (_, i) => amplitude * Math.sin((2 * Math.PI * i) / 64));
}

describe("rms", () => {
  it("is 0 for silence and for an empty block", () => {
    expect(rms(new Float32Array(512))).toBe(0);
    expect(rms(new Float32Array())).toBe(0);
  });

  it("is amplitude / √2 for a sine wave", () => {
    expect(rms(sine(0.5))).toBeCloseTo(0.5 / Math.SQRT2, 3);
  });
});

describe("levelFromRms", () => {
  it("maps the floor and below to 0, full scale to 1", () => {
    expect(levelFromRms(0)).toBe(0);
    expect(levelFromRms(0.0001)).toBe(0); // -80 dBFS
    expect(levelFromRms(1)).toBe(1);
  });

  it("puts -30 dBFS (normal speech) in the middle of the bar", () => {
    expect(levelFromRms(10 ** (-30 / 20))).toBeCloseTo(0.5);
  });

  it("counts normal speech as speech, and room noise as not", () => {
    expect(levelFromRms(rms(sine(0.1)))).toBeGreaterThan(SPEECH_LEVEL); // ~-23 dBFS
    expect(levelFromRms(rms(sine(0.003)))).toBeLessThan(SPEECH_LEVEL); // ~-53 dBFS
  });
});

describe("smoothLevel", () => {
  it("rises faster than it falls", () => {
    const up = smoothLevel(0, 1) - 0;
    const down = 1 - smoothLevel(1, 0);
    expect(up).toBeGreaterThan(down);
  });

  it("stays put when the input doesn't change", () => {
    expect(smoothLevel(0.4, 0.4)).toBe(0.4);
  });
});

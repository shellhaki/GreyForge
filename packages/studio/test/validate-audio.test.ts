import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";

import { validateAudio } from "../src/index.js";
import { makeWav } from "./wav-helper.js";

function withTempDir(body: (dir: string) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "greyforge-audio-"));
  return body(dir).finally(() => {
    rmSync(dir, { recursive: true, force: true });
  });
}

describe("validateAudio", () => {
  test("valid 16-bit WAV passes with stats", async () => {
    await withTempDir(async (dir) => {
      const report = await validateAudio(makeWav(dir, "ok.wav"));
      expect(report.passed).toBe(true);
      expect(report.issues).toEqual([]);
      expect(report.stats).toMatchObject({
        format: "wav",
        audioFormat: 1,
        channels: 1,
        sampleRate: 8000,
        bitsPerSample: 16,
        clippedSamples: 0,
        clippedFraction: 0,
      });
      expect(report.stats.durationSec as number).toBeCloseTo(0.1, 2);
    });
  });

  test("8, 24 and 32-bit int WAVs pass", async () => {
    await withTempDir(async (dir) => {
      for (const bits of [8, 24, 32]) {
        const report = await validateAudio(makeWav(dir, `ok${String(bits)}.wav`, { bits }));
        expect(report.passed).toBe(true);
        expect(report.stats).toMatchObject({ bitsPerSample: bits });
      }
    });
  });

  test("float32 WAV passes", async () => {
    await withTempDir(async (dir) => {
      const report = await validateAudio(
        makeWav(dir, "float.wav", { bits: 32, audioFormat: 3, amplitude: 0.5 }),
      );
      expect(report.passed).toBe(true);
    });
  });

  test("clipped 16-bit WAV reports clipping", async () => {
    await withTempDir(async (dir) => {
      const report = await validateAudio(makeWav(dir, "hot.wav", { amplitude: 1.5 }));
      expect(report.passed).toBe(false);
      expect(report.issues[0]?.code).toBe("clipping");
      expect(report.issues[0]?.fix).toContain("gain");
      expect(report.stats.clippedFraction as number).toBeGreaterThan(0);
    });
  });

  test("clipped float WAV reports clipping", async () => {
    await withTempDir(async (dir) => {
      const report = await validateAudio(
        makeWav(dir, "hot.wav", { bits: 32, audioFormat: 3, amplitude: 2 }),
      );
      expect(report.issues[0]?.code).toBe("clipping");
    });
  });

  test("clipping tolerance is respected", async () => {
    await withTempDir(async (dir) => {
      const path = makeWav(dir, "hot.wav", { amplitude: 1.5 });
      const strict = await validateAudio(path);
      expect(strict.passed).toBe(false);
      const lenient = await validateAudio(path, { clippingTolerance: 1 });
      expect(lenient.passed).toBe(true);
    });
  });

  test("garbage bytes report unsupported-format", async () => {
    await withTempDir(async (dir) => {
      const path = join(dir, "junk.bin");
      writeFileSync(path, "definitely not audio data of any kind");
      const report = await validateAudio(path);
      expect(report.issues[0]?.code).toBe("unsupported-format");
      expect(report.issues[0]?.fix.length).toBeGreaterThan(0);
    });
  });

  test("RIFF without fmt chunk reports bad-header", async () => {
    await withTempDir(async (dir) => {
      const path = join(dir, "broken.wav");
      const header = Buffer.alloc(12);
      header.write("RIFF", 0);
      header.writeUInt32LE(4, 4);
      header.write("WAVE", 8);
      writeFileSync(path, header);
      const report = await validateAudio(path);
      expect(report.issues[0]?.code).toBe("bad-header");
    });
  });

  test("ADPCM encoding reports unsupported-encoding", async () => {
    await withTempDir(async (dir) => {
      const report = await validateAudio(makeWav(dir, "adpcm.wav", { audioFormat: 6 }));
      expect(report.issues[0]?.code).toBe("unsupported-encoding");
    });
  });

  test("OGG magic passes with format stats", async () => {
    await withTempDir(async (dir) => {
      const path = join(dir, "sound.ogg");
      writeFileSync(path, Buffer.concat([Buffer.from("OggS", "ascii"), Buffer.alloc(100)]));
      const report = await validateAudio(path);
      expect(report.passed).toBe(true);
      expect(report.stats).toMatchObject({ format: "ogg" });
    });
  });

  test("formats rule narrows allowed formats", async () => {
    await withTempDir(async (dir) => {
      const path = join(dir, "sound.ogg");
      writeFileSync(path, Buffer.concat([Buffer.from("OggS", "ascii"), Buffer.alloc(100)]));
      const report = await validateAudio(path, { formats: ["wav"] });
      expect(report.issues[0]?.code).toBe("format-not-allowed");
    });
  });

  test("missing file reports unreadable", async () => {
    await withTempDir(async (dir) => {
      const report = await validateAudio(join(dir, "missing.wav"));
      expect(report.issues[0]?.code).toBe("unreadable");
    });
  });

  test("unusual bit depth warns instead of scanning", async () => {
    await withTempDir(async (dir) => {
      const report = await validateAudio(makeWav(dir, "odd.wav", { bits: 20 }));
      expect(report.passed).toBe(true);
      expect(report.issues[0]?.severity).toBe("warning");
      expect(report.issues[0]?.code).toBe("unscanned-samples");
    });
  });

  test("invalid tolerance throws a programmer error", async () => {
    await withTempDir(async (dir) => {
      const path = makeWav(dir, "ok.wav");
      await expect(validateAudio(path, { clippingTolerance: 2 })).rejects.toThrow("clippingTolerance");
      await expect(validateAudio(path, { clippingTolerance: -1 })).rejects.toThrow("clippingTolerance");
    });
  });
});

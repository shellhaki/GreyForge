import { writeFileSync } from "node:fs";
import { join } from "node:path";

export interface WavOptions {
  sampleRate?: number;
  channels?: number;
  bits?: number;
  seconds?: number;
  frequency?: number;
  amplitude?: number;
  audioFormat?: number;
}

export function makeWav(dir: string, name: string, options: WavOptions = {}): string {
  const sampleRate = options.sampleRate ?? 8000;
  const channels = options.channels ?? 1;
  const bits = options.bits ?? 16;
  const seconds = options.seconds ?? 0.1;
  const frequency = options.frequency ?? 440;
  const amplitude = options.amplitude ?? 0.5;
  const audioFormat = options.audioFormat ?? 1;
  const frames = Math.floor(sampleRate * seconds);
  const bytesPerSample = bits / 8;
  const data = Buffer.alloc(frames * channels * bytesPerSample);
  for (let frame = 0; frame < frames; frame += 1) {
    const value = Math.sin((2 * Math.PI * frequency * frame) / sampleRate) * amplitude;
    for (let channel = 0; channel < channels; channel += 1) {
      const offset = (frame * channels + channel) * bytesPerSample;
      if (audioFormat === 3 && bits === 32) {
        data.writeFloatLE(value, offset);
      } else if (bits === 8) {
        data.writeUInt8(Math.max(0, Math.min(255, Math.round(128 + value * 127))), offset);
      } else if (bits === 16) {
        data.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(value * 32767))), offset);
      } else if (bits === 24) {
        data.writeIntLE(Math.max(-8388608, Math.min(8388607, Math.round(value * 8388607))), offset, 3);
      } else if (bits === 32) {
        data.writeInt32LE(Math.max(-2147483648, Math.min(2147483647, Math.round(value * 2147483647))), offset);
      }
    }
  }
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(audioFormat, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(Math.floor((sampleRate * channels * bits) / 8), 28);
  header.writeUInt16LE(Math.floor((channels * bits) / 8), 32);
  header.writeUInt16LE(bits, 34);
  header.write("data", 36);
  header.writeUInt32LE(data.length, 40);
  const path = join(dir, name);
  writeFileSync(path, Buffer.concat([header, data]));
  return path;
}

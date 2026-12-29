import { afterEach, beforeEach, expect, it, vi } from "vitest";

class MockProcessor {
  port = { onmessage: (_event: { data: unknown }) => {}, postMessage: vi.fn() };
  send(data: unknown) {
    this.port.onmessage({ data });
  }
}

const processors = new Map<string, typeof MockProcessor>();

beforeEach(async () => {
  vi.resetModules();
  vi.stubGlobal("AudioWorkletProcessor", MockProcessor);
  vi.stubGlobal("sampleRate", 48000);
  vi.stubGlobal("registerProcessor", (name: string, ctor: typeof MockProcessor) => {
    processors.set(name, ctor);
  });
  await import("./recording-processor.ts");
  await import("./granular-processor.ts");
});

afterEach(() => {
  processors.clear();
  vi.unstubAllGlobals();
});

function processor(name: string) {
  const Processor = processors.get(name);
  if (!Processor) throw new Error(name);
  return new Processor();
}

const start = { type: "start", totalSamples: 128, chunkCount: 1, fadeSamples: 0 };

it("transfers the recorded samples when SharedArrayBuffer is unavailable", () => {
  vi.stubGlobal("SharedArrayBuffer", undefined);
  const recorder = processor("recording-processor");
  recorder.send(start);
  recorder.send({ type: "stop" });
  const [message, transfer] = recorder.port.postMessage.mock.lastCall ?? [];
  expect(message.type).toBe("complete");
  expect(message.buffer).toBeInstanceOf(Float32Array);
  expect(message.buffer.length).toBe(start.totalSamples);
  expect(transfer[0]).toBe(message.buffer.buffer);
});

it("loads copied samples without a SharedArrayBuffer constructor", () => {
  vi.stubGlobal("SharedArrayBuffer", undefined);
  const synth = processor("granular-processor");
  const buffer = new Float32Array(128);
  synth.send({ type: "setBuffer", buffer });
  expect(synth).toHaveProperty("buffer", buffer);
});

it("keeps the shared recording in place and supports a shared playback buffer", () => {
  const sharedBuffer = new SharedArrayBuffer(128 * Float32Array.BYTES_PER_ELEMENT);
  const recorder = processor("recording-processor");
  recorder.send({ ...start, sharedBuffer });
  recorder.send({ type: "stop" });
  expect(recorder.port.postMessage).toHaveBeenLastCalledWith({ type: "complete" });
  const synth = processor("granular-processor");
  synth.send({ type: "setBuffer", buffer: sharedBuffer });
  expect(Reflect.get(synth, "buffer").buffer).toBe(sharedBuffer);
});

import assert from "node:assert/strict";
import { mkdtempDisposableSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { chromium } from "playwright";
import { preview } from "vite";

const base = "/opencollidoscope-web/";
const temp = mkdtempDisposableSync(join(tmpdir(), "collidoscope-"));
let server;
let browser;
let url;

// 48 kHz, mono PCM. Chromium loops the file instead of opening the real microphone.
function makeTone() {
  const rate = 48000;
  const wav = Buffer.alloc(44 + rate * 2);
  wav.write("RIFF");
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(wav.length - 44, 40);
  for (let i = 0; i < rate; i++) {
    wav.writeInt16LE(Math.round(11000 * Math.sin((2 * Math.PI * 440 * i) / rate)), 44 + i * 2);
  }
  return wav;
}

before(async () => {
  // Use the built site without the dev server's isolation headers, as on Pages.
  server = await preview({
    configFile: false,
    base,
    appType: "mpa",
    preview: { host: "127.0.0.1", port: 0 },
  });
  url = new URL(base, server.resolvedUrls.local[0]).href;
  const input = join(temp.path, "tone.wav");
  writeFileSync(input, makeTone());
  browser = await chromium.launch({
    args: [
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
      `--use-file-for-fake-audio-capture=${input}`,
      "--mute-audio",
    ],
  });
});

after(async () => {
  try {
    await Promise.all([browser?.close(), server?.close()]);
  } finally {
    temp.remove();
  }
});

async function openSite(t, isolated) {
  const page = await browser.newPage({ viewport: { width: 1400, height: 1050 } });
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, []);
  });
  await page.addInitScript((useIsolation) => {
    if (!useIsolation) window.coi = { shouldRegister: () => false };
    // Both the muted recorder and the synth connect to the destination.
    const meters = [];
    window.hasOutput = () => meters.some((read) => read());
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (dest, ...args) {
      if (dest instanceof AudioDestinationNode) {
        const meter = this.context.createAnalyser();
        connect.call(this, meter);
        const samples = new Float32Array(meter.fftSize);
        meters.push(() => {
          meter.getFloatTimeDomainData(samples);
          return samples.some((value) => Math.abs(value) > 0.001);
        });
      }
      return connect.call(this, dest, ...args);
    };
  }, isolated);
  await page.goto(url);
  await page.waitForFunction(
    (expected) =>
      crossOriginIsolated === expected &&
      (typeof SharedArrayBuffer !== "undefined") === expected &&
      Boolean(navigator.serviceWorker.controller) === expected,
    isolated,
  );
  return page;
}

for (const isolated of [true, false]) {
  test(`record, select and play with crossOriginIsolated=${isolated}`, async (t) => {
    const page = await openSite(t, isolated);
    await page.getByText("音声を開始", { exact: true }).click();
    await page.getByRole("button", { name: "ソロモード" }).click();
    await page.locator('[aria-label="録音"]:enabled').click();
    await page.getByText("録音済み", { exact: true }).waitFor();

    const selection = page.getByRole("slider", { name: "選択開始位置" });
    const initial = await selection.inputValue();
    await page.locator('canvas[aria-label="波形表示"]').click({ position: { x: 35, y: 32 } });
    await page.waitForFunction(
      ([slider, previous]) => Number(slider.value) > 0 && slider.value !== previous,
      [await selection.elementHandle(), initial],
    );

    const key = page.locator('[data-relative-semitone="0"]');
    await key.hover();
    assert.equal(await page.evaluate(() => window.hasOutput()), false);
    await page.mouse.down();
    try {
      await page.waitForFunction(() => window.hasOutput());
    } finally {
      await page.mouse.up();
    }
  });
}

test("a saved preset restores the recording duration after a reset and reload", async (t) => {
  const page = await openSite(t, true);
  const openAudio = async () => {
    await page.getByLabel("設定パネルを開く").click();
    await page.getByRole("button", { name: "音声", exact: true }).click();
  };
  const duration = page.getByRole("slider", { name: "録音時間" });
  const presets = page.getByRole("button", { name: "プリセット", exact: true });
  await openAudio();
  const initial = await duration.inputValue();
  await duration.press("ArrowRight");
  const saved = await duration.inputValue();
  assert.notEqual(saved, initial);

  await presets.click();
  await page.getByLabel("プリセット名").fill("E2E preset");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  const preset = page.getByText("E2E preset", { exact: true });
  await preset.waitFor();
  await page.getByRole("button", { name: "設定をリセット" }).click();
  assert.equal(await duration.inputValue(), initial);
  await page.reload();
  await openAudio();
  assert.equal(await duration.inputValue(), initial);
  await presets.click();
  await preset.waitFor();
  await page.getByRole("button", { name: "読込", exact: true }).click();
  await page.getByText('プリセット "E2E preset" を読み込みました').waitFor();
  assert.equal(await duration.inputValue(), saved);
});

/** Run against the local app and existing synthetic demo account. Outputs timings only. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "../frontend/node_modules/playwright/index.mjs";

const base = process.env.HERCIRCLE_BENCHMARK_URL || "http://localhost:3000";
assert(process.env.HERCIRCLE_DEMO_PASSWORD, "Load the private demo account settings.");
const fixtures = JSON.parse(await readFile(new URL("../backend/evaluations/phase2.json", import.meta.url))).slice(0, 3);
const directory = await mkdtemp(join(tmpdir(), "hercircle-audio-"));
let browser;
let failed = false;
function failure(error) {
  const message = String(error.message);
  const category = /has been closed|Target closed/i.test(message) ? "browser closed"
    : /strict mode violation/i.test(message) ? "ambiguous selector"
      : /timeout/i.test(message) ? "timeout" : "unexpected";
  return `${error.name} (${category})`;
}
try {
  browser = await chromium.launch({ channel: "chrome", headless: !process.argv.includes("--headed"),
    args: ["--autoplay-policy=no-user-gesture-required"] });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.setDefaultNavigationTimeout(15000);
  await page.addInitScript(() => {
    window.voiceSamples = [];
    window.addEventListener("hercircle:voice-timing", ({ detail }) => window.voiceSamples.push(detail));
    class FixtureAudioContext {
      async resume() {}
      async close() {}
      createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
      createAnalyser() {
        const start = performance.now();
        return { fftSize: 32, getFloatTimeDomainData(buffer) {
          // Feed a timed speech envelope to the actual app detector. The WAV
          // below is the independent input to the multipart/STT path.
          const time = performance.now() - start;
          buffer.fill(time >= 140 && time <= 740 ? 0.08 : 0);
        } };
      }
    }
    class FixtureRecorder {
      static isTypeSupported() { return true; }
      mimeType = "audio/wav";
      state = "inactive";
      start() { this.state = "recording"; }
      stop() {
        this.state = "inactive";
        const bytes = Uint8Array.from(atob(window.fixture), (byte) => byte.charCodeAt(0));
        this.ondataavailable({ data: new Blob([bytes], { type: this.mimeType }) });
        this.onstop();
      }
    }
    Object.defineProperty(window, "AudioContext", { value: FixtureAudioContext });
    Object.defineProperty(window, "MediaRecorder", { value: FixtureRecorder });
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
      value: async () => ({ getTracks: () => [{ stop() {} }], getAudioTracks: () => [{}] }),
    });
  });
  await page.goto(base + "/login");
  await page.getByLabel("Email address").fill("hercircle-demo-patient@example.com");
  await page.getByLabel("Password").fill(process.env.HERCIRCLE_DEMO_PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL(base + "/patient");
  for (const [index, test] of fixtures.entries()) {
    const mode = index === 0 ? "natural" : "device";
    let draft;
    let status;
    let stage = "setup";
    try {
      const fixture = join(directory, `${test.id}.wav`);
      execFileSync("say", ["-o", fixture, "--data-format=LEI16@24000", test.text], { stdio: "ignore" });
      await page.goto(base + "/patient/check-in?voiceTiming=1");
      await page.waitForFunction(() => window.voiceSamples.some((sample) => sample.stage === "ready"));
      await page.evaluate((fixture) => { window.fixture = fixture; }, (await readFile(fixture)).toString("base64"));
      await page.locator("summary").filter({ hasText: /^(Set up voice|Voice settings)$/ }).click();
      for (const label of [/Allow audio processing/, /Allow AI processing/]) {
        const option = page.getByLabel(label);
        if (!await option.isChecked()) await option.check();
      }
      await page.getByLabel("Reply voice").selectOption(mode);
      stage = "start click";
      const created = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/checkin/conversations");
      await page.getByRole("button", { name: "Start check-in" }).press("Enter");
      stage = "conversation created";
      const response = await created;
      status = response.status();
      if (!response.ok()) throw new Error("Check-in request failed");
      draft = (await response.json()).id;
      stage = "timed turn";
      await page.waitForFunction(() => window.voiceSamples.some((point) => point.stage === "llm"), undefined, { timeout: 20000 });
      stage = "playback";
      await page.waitForFunction((mode) => {
        const llm = window.voiceSamples.findIndex((point) => point.stage === "llm");
        return window.voiceSamples.slice(llm + 1).some((point) => point.stage === mode + "_playback_start");
      }, mode, { timeout: 8000 });
      console.log(`PASS ${test.id} ${mode}`);
    } catch (error) {
      console.log(`FAIL ${test.id} ${mode} ${stage} ${failure(error)}${status ? ` HTTP ${status}` : ""}`);
      failed = true;
    } finally {
      const samples = await page.evaluate(() => window.voiceSamples).catch(() => []);
      console.log(JSON.stringify({ case: test.id, mode, samples }));
      if (draft && !page.isClosed()) {
        const result = await page.request.post(base + `/api/checkin/drafts/${draft}/discard`, {
          headers: { origin: new URL(base).origin },
        });
        if (!result.ok()) {
          console.log(`FAIL ${test.id} draft cleanup HTTP ${result.status()}`);
          failed = true;
        }
      }
    }
  }
} catch (error) {
  console.error(`FAIL browser setup ${failure(error)}`);
  failed = true;
} finally {
  await browser?.close();
  await rm(directory, { recursive: true, force: true });
}
process.exitCode = failed ? 1 : 0;

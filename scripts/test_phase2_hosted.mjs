/** Run from the workspace root with the local app and seeded Supabase available. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "../frontend/node_modules/playwright/index.mjs";
import { createClient } from "../frontend/node_modules/@supabase/supabase-js/dist/index.mjs";

const home = process.env.HERCIRCLE_BENCHMARK_URL || "http://localhost:3000";
const cartesia = process.argv.includes("--cartesia");
const password = process.env.HERCIRCLE_DEMO_PASSWORD;
const developerKey = process.env.HERCIRCLE_PLAYGROUND_KEY;
assert(password && process.env.SUPABASE_URL && process.env.SUPABASE_PUBLISHABLE_KEY,
       "Load the workspace environment and private demo credentials.");
let stage = "browser startup";
const playgroundOnly = process.argv.includes("--playground-only");
const fixture = playgroundOnly ? null : (await readFile(".preflight/autumn.wav")).toString("base64");
const browser = await chromium.launch({ channel: "chrome", headless: true,
  args: ["--autoplay-policy=no-user-gesture-required"] });
let context;

function identity(role) {
  return `hercircle-demo-${role}@example.com`;
}

async function login(page, role) {
  await page.goto(home + "/login");
  await page.getByLabel("Email address").fill(identity(role));
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL(home + "/patient", { timeout: 15000 });
}

async function ensureChoice(page, label) {
  const option = page.getByLabel(label);
  if (!await option.isChecked()) await option.click();
  await option.waitFor();
  await page.waitForFunction((text) => [...document.querySelectorAll("label")].some(
    (label) => label.textContent.includes(text) && label.querySelector("input")?.checked,
  ), label.source);
}

async function responseOf(page, end, action) {
  const response = page.waitForResponse((value) => new URL(value.url()).pathname.endsWith(end)
    && value.request().method() === "POST", { timeout: 90000 });
  await action();
  const result = await response;
  assert(result.ok(), `Unexpected HTTP ${result.status()} at ${end}`);
  return result;
}

async function verifyPlayground(page) {
  if (developerKey) {
    stage = "developer-only playground live override";
    await page.goto(home + "/developer/playground");
    const unauthorized = await page.request.get(home + "/api/developer/prompts");
    assert.equal(unauthorized.status(), 404);
    await page.getByLabel("Developer access key").fill(developerKey);
    await page.getByRole("button", { name: "Unlock playground" }).click();
    await page.getByLabel("Prompt", { exact: true }).selectOption("voice_companion");
    await page.getByLabel("Temporary system prompt").fill("Use this fictional check-in. Ask exactly one short question.");
    await page.getByLabel("Fictional patient input").fill("Today I had a hot flash.");
    await page.getByLabel("All inputs are fictional").check();
    const run = await responseOf(page, "/api/developer/run", () => page.getByRole("button", { name: "Run test" }).click());
    const output = await run.json();
    assert(output.sha256 && output.model && output.output.text);
    console.log("PASS developer authorization and live temporary prompt override");
  } else {
    console.log("SKIPPED developer playground: private key is not configured");
  }
}

try {
  context = await browser.newContext();
  const page = await context.newPage();
  if (!playgroundOnly) {
    // The capture source is fictional PCM. The app, multipart request, provider and media playback are real.
    await page.addInitScript(({ encoded, cartesia }) => {
      const bytes = Uint8Array.from(atob(encoded), (value) => value.charCodeAt(0));
      class FixtureRecorder {
        static isTypeSupported() { return true; }
        mimeType = "audio/wav";
        state = "inactive";
        start() { this.state = "recording"; }
        stop() {
          this.state = "inactive";
          this.ondataavailable({ data: new Blob([bytes], { type: this.mimeType }) });
          this.onstop();
        }
      }
      Object.defineProperty(window, "MediaRecorder", { value: FixtureRecorder });
      Object.defineProperty(navigator.mediaDevices, "getUserMedia", { value: async () => new MediaStream() });
      const OriginalAudio = window.Audio;
      window.Audio = function (...args) {
        const output = new OriginalAudio(...args);
        output.addEventListener("playing", () => document.documentElement.setAttribute("data-test-played", "yes"));
        return output;
      };
      if (cartesia) {
        const start = AudioBufferSourceNode.prototype.start;
        AudioBufferSourceNode.prototype.start = function (...args) {
          const result = start.apply(this, args);
          this.addEventListener("ended", () => {
            document.documentElement.setAttribute("data-test-played", "yes");
          }, { once: true });
          return result;
        };
        window.voiceMeasurements = [];
        window.addEventListener("hercircle:voice-timing", ({ detail }) => window.voiceMeasurements.push(detail));
      }
    }, { encoded: fixture, cartesia });
    stage = "real patient sign-in and consent";
    await login(page, "patient");
    stage = "patient check-in page";
    if (cartesia) await page.goto(home + "/patient?voiceTiming=1");
    await page.getByRole("heading", { name: "Voice check-in" }).waitFor();
    stage = "patient voice settings";
    await page.locator("summary").filter({ hasText: /^(Set up voice|Voice settings)$/ }).click();
    await page.getByLabel("Hands-free voice turns").uncheck();
    stage = "voice processing consent";
    await ensureChoice(page, /Allow audio processing/);
    stage = "AI processing consent";
    await ensureChoice(page, /Allow AI processing/);
    stage = "live intro and playable speech";
    const speech = cartesia ? page.waitForResponse((value) => value.url().endsWith("/speech"), { timeout: 15000 }) : null;
    await responseOf(page, "/api/checkin/conversations", () => page.getByRole("button", { name: "Start check-in" }).press("Enter"));
    if (speech) assert.equal((await speech).headers()["content-type"], "audio/x-hercircle-pcm");
    await page.waitForFunction(() => document.documentElement.getAttribute("data-test-played") === "yes", null, { timeout: 45000 });
    await page.getByRole("button", { name: "Record response" }).waitFor();
    console.log(`PASS hosted check-in intro and real ${cartesia ? "Cartesia" : "Orpheus"} playback`);
    stage = "live transcription and multi-turn follow-up";
    await page.getByRole("button", { name: "Record response" }).click();
    const transcribed = await responseOf(page, "/voice/transcriptions",
      () => page.getByRole("button", { name: "Stop recording" }).click());
    assert((await transcribed.json()).text.match(/hot flashes|night sweats/i));
    if (cartesia) await page.evaluate(() => document.documentElement.removeAttribute("data-test-played"));
    const followUpAudio = cartesia
      ? page.waitForResponse((response) => response.url().endsWith("/speech"), { timeout: 15000 }) : null;
    await responseOf(page, "/turns", () => page.getByRole("button", { name: "Send response" }).click());
    if (followUpAudio) {
      assert.equal((await followUpAudio).headers()["content-type"], "audio/x-hercircle-pcm");
      await page.waitForFunction(() => document.documentElement.getAttribute("data-test-played") === "yes", null, { timeout: 15000 });
      await page.getByRole("button", { name: "Record response" }).waitFor();
      console.log("PASS live conversational reply played through Cartesia");
    }
    await page.getByLabel("Type your response").fill("Today I had hot flashes twice and they disrupted my sleep.");
    const turn = await responseOf(page, "/turns", () => page.getByRole("button", { name: "Send response" }).click());
    assert((await turn.json()).turns.length === 3);
    console.log("PASS hosted WAV transcription, text response, and persisted multi-turn context");
    stage = "live extraction and edited confirmation";
    const finish = await responseOf(page, "/finish", () => page.getByRole("button", { name: "Finish and review" }).click());
    assert((await finish.json()).observations.length > 0);
    await page.getByRole("textbox", { name: "Observation", exact: true }).first().fill("Fictional demo hot flashes");
    const confirm = await responseOf(page, "/confirm", () => page.getByRole("button", { name: "Confirm and save" }).click());
    const raw = await confirm.json();
    const receipt = Array.isArray(raw) ? raw[0] : raw;
    assert(receipt.observations.some((item) => item.label === "Fictional demo hot flashes"));
    await page.getByRole("heading", { name: "Check-in saved" }).waitFor();
    const request = confirm.request().postDataJSON();
    const repeat = await page.evaluate(async ({ endpoint, payload }) => {
      const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload) });
      return response.status;
    }, { endpoint: new URL(confirm.url()).pathname, payload: request });
    assert.equal(repeat, 200);
    console.log("PASS hosted extracted draft, edited transactional confirmation, and duplicate retry");
    stage = "actual patient JWT RLS";
    for (const role of ["patient", "patient-b"]) {
      const client = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_PUBLISHABLE_KEY,
        { auth: { persistSession: false, autoRefreshToken: false } });
      const { error } = await client.auth.signInWithPassword({ email: identity(role), password });
      assert.equal(error, null);
      const result = await client.from("hercircle_confirmed_checkins").select("id").eq("id", receipt.id);
      assert.equal(result.error, null);
      assert.equal(result.data.length, role === "patient" ? 1 : 0);
      await client.auth.signOut({ scope: "local" });
    }
    console.log("PASS hosted confirmed-record patient isolation under actual Supabase RLS");
  }
  if (cartesia) console.log(JSON.stringify(await page.evaluate(() => window.voiceMeasurements)));
  else await verifyPlayground(page);
} catch (error) {
  console.error(`FAIL ${stage}: ${error.name}${error.code ? ` (${error.code})` : ""}`);
  process.exitCode = 1;
} finally {
  await context?.close();
  await browser.close();
}

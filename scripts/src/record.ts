/**
 * Records the demo video with no one at the screen: headless Chromium films the live dashboard while
 * `npm run demo -- clean --skip dayo:1` runs, and scrolls to whatever the demo is doing.
 *
 *   npm run record -- --test     20 s dry run: dashboard sections + one Lasna and one Base explorer page
 *   npm run record               the real, one-time circle 3 run
 *
 * Writes docs/video/<raw>.webm and docs/video/steps.json (step times in seconds from the start of the video).
 * Build the mp4 afterwards with `npm run video`.
 */
import { spawn } from "node:child_process";
import { mkdirSync, renameSync, writeFileSync, createWriteStream } from "node:fs";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { chromium, type Page } from "playwright";
import { ROOT } from "./lib/config.js";

const DASHBOARD = process.env.DASHBOARD_URL ?? "https://ajochain-production.up.railway.app/?circle=3";
const LASNA_TX = "https://lasna.reactscan.net/tx/";
/** Blockscout, because Basescan shows headless browsers a Cloudflare challenge. */
const BASE_TX = process.env.BASE_TX_EXPLORER ?? "https://base-sepolia.blockscout.com/tx/";
const OUT = resolve(ROOT, "docs/video");
const VIEWPORT = { width: 1920, height: 1080 };
const EXPLORER_HOLD_MS = 12_000;

/** Known circle 1 hashes for the dry run's explorer check. */
const SAMPLE = {
  lasna: "0x00fbca382f26e6826cb374f7139947d2a96870e92b18d534ec113263192bd4dc",
  base: "0xad5bf685ea9105c10d866a6ac5e6cf5913612b2507395a569937cd5300c63afd",
};

const test = process.argv.includes("--test");
mkdirSync(OUT, { recursive: true });

// The installed Google Chrome: no separate browser download needed.
const browser = await chromium.launch({ channel: "chrome" });
const context = await browser.newContext({ viewport: VIEWPORT, recordVideo: { dir: OUT, size: VIEWPORT } });
const page = await context.newPage();
const t0 = Date.now();
const steps: { name: string; t: number }[] = [];
const txs: Record<string, string> = {};

function mark(name: string): void {
  const t = Math.round((Date.now() - t0) / 100) / 10;
  steps.push({ name, t });
  console.log(`[record ${t.toFixed(1).padStart(6)} s] ${name}`);
}

const hold = (ms: number) => page.waitForTimeout(ms);

/** Loads the dashboard; it polls forever, so wait for its sections rather than for network idle. */
async function dashboard(): Promise<void> {
  mark("load:dashboard");
  await page.goto(DASHBOARD, { waitUntil: "domcontentloaded", timeout: 60_000 }).catch(() => undefined);
  await page.waitForSelector("#loop", { timeout: 30_000 }).catch(() => undefined);
  await hold(2_500);
  mark("view:dashboard");
}

/** Dry run only: a screenshot to check framing without decoding the video. */
async function snap(name: string): Promise<void> {
  if (process.env.SNAP_DIR) await page.screenshot({ path: resolve(process.env.SNAP_DIR, `${name}.png`) });
}

async function scrollTo(page: Page, id: string): Promise<void> {
  await page.evaluate((target) => {
    const el = target === "top" ? document.body : document.getElementById(target);
    if (target === "top") window.scrollTo({ top: 0, behavior: "smooth" });
    else el?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, id);
  await hold(1_200);
}

/** Opens an explorer page in the same tab, waits until it has rendered the transaction, then holds on it. */
async function explorer(name: string, url: string, ms = EXPLORER_HOLD_MS): Promise<void> {
  mark(`load:${name}`);
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60_000 }).catch(() => undefined);
  await page
    .waitForFunction(() => !/Fetching transaction|Just a moment/i.test(document.body?.innerText ?? ""), null, { timeout: 30_000 })
    .catch(() => undefined);
  await hold(1_000);
  mark(`view:${name}`);
  console.log(`  page title: ${await page.title().catch(() => "?")}`);
  await hold(ms);
  mark(`view-end:${name}`);
}

/** The deadline wait: show the round-0 loop on the explorers, then return to the live feed. */
async function explainWait(): Promise<void> {
  await hold(6_000);
  mark("explore-start");
  if (txs.lasna) await explorer("lasna", LASNA_TX + txs.lasna);
  if (txs["callback-base"]) await explorer("base", BASE_TX + txs["callback-base"]);
  mark("explore-end");
  await dashboard();
  await scrollTo(page, "loop");
}

async function finale(): Promise<void> {
  await dashboard();
  mark("final-members");
  await scrollTo(page, "members");
  await hold(7_000);
  mark("final-gate");
  if (txs["gate-dayo-rejected"]) await explorer("gate-dayo", BASE_TX + txs["gate-dayo-rejected"], 7_000);
  if (txs["gate-efe-accepted"]) await explorer("gate-efe", BASE_TX + txs["gate-efe-accepted"], 7_000);
  await dashboard();
  mark("final-verify");
  await scrollTo(page, "verify");
  await hold(8_000);
}

async function dryRun(): Promise<void> {
  await dashboard();
  mark("joins");
  await hold(2_000);
  await snap("1-hero");
  await scrollTo(page, "members");
  mark("activated");
  await hold(1_500);
  await snap("2-members");
  await scrollTo(page, "loop");
  mark("round1-wait");
  await snap("3-loop");
  mark("explore-start");
  await explorer("lasna", LASNA_TX + SAMPLE.lasna, 3_000);
  await snap("4-lasna");
  await explorer("base", BASE_TX + SAMPLE.base, 3_000);
  await snap("5-base");
  mark("explore-end");
  await dashboard();
  await scrollTo(page, "loop");
  mark("round1-settled");
  mark("final-verify");
  await scrollTo(page, "verify");
  await hold(1_500);
  await snap("6-verify");
}

async function liveRun(): Promise<number> {
  await dashboard();
  await hold(4_000);
  const log = createWriteStream(resolve(OUT, "demo-output.log"));
  const child = spawn("npm", ["run", "-s", "demo", "--", "clean", "--skip", "dayo:1"], {
    cwd: resolve(ROOT, "scripts"),
    env: { ...process.env, DEMO_MARKERS: "1" },
    shell: true,
  });
  child.stderr.pipe(process.stderr);
  child.stderr.pipe(log);
  const exited = new Promise<number>((done) => child.on("close", (code) => done(code ?? 1)));

  for await (const line of createInterface({ input: child.stdout })) {
    log.write(`${line}\n`);
    if (line.startsWith("@@TX ")) {
      const [, label, hash] = line.split(" ");
      txs[label] = hash;
      continue;
    }
    if (!line.startsWith("@@STEP ")) {
      console.log(line);
      continue;
    }
    const step = line.slice("@@STEP ".length).trim();
    mark(step);
    try {
      if (step === "joins") await scrollTo(page, "top");
      else if (step === "activated") await scrollTo(page, "members");
      else if (/^round\d$/.test(step)) await scrollTo(page, "loop");
      else if (step === "round1-wait") await explainWait();
      else if (step === "done") await finale();
    } catch (err) {
      // A camera problem must never stop the one-time demo run.
      console.error(`[record] ${step}: ${(err as Error).message.split("\n")[0]}`);
    }
  }
  log.end();
  return exited;
}

let code = 0;
try {
  if (test) await dryRun();
  else code = await liveRun();
} finally {
  mark("end");
  const video = page.video();
  await context.close();
  await browser.close();
  const raw = resolve(OUT, test ? "raw-test.webm" : "raw-demo.webm");
  if (video) renameSync(await video.path(), raw);
  const file = resolve(OUT, test ? "steps-test.json" : "steps.json");
  writeFileSync(file, `${JSON.stringify({ video: raw.split(/[\\/]/).pop(), dashboard: DASHBOARD, steps, txs }, null, 2)}\n`);
  console.log(`\nVideo: ${raw}\nSteps: ${file}`);
}
process.exitCode = code;

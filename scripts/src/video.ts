/**
 * Builds the demo mp4 from the raw recording and its step log (see record.ts).
 *
 *   npm run video -- --test     docs/video/raw-test.webm + steps-test.json -> ajochain-test.mp4
 *   npm run video               docs/video/raw-demo.webm + steps.json      -> ajochain-demo.mp4
 *
 * The deadline wait (round1-wait -> round1-settled) and every page load (load:x -> view:x) are sped up; explorer
 * views (view:x -> view-end:x) always play at normal speed.
 * If the result is still longer than TARGET_S, everything else is sped up uniformly (up to MAX_REST_SPEED), and only
 * then does the wait go faster than WAIT_SPEED (up to MAX_WAIT_SPEED). Captions are burned in with drawtext; if that fails, the video is built without them.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import ffmpegPath from "ffmpeg-static";
import { ROOT } from "./lib/config.js";

const OUT = resolve(ROOT, "docs/video");
const TARGET_S = 160;
const WAIT_SPEED = 6;
const MAX_WAIT_SPEED = 20;
const MAX_REST_SPEED = 3;
const FONTS = ["C:/Windows/Fonts/segoeui.ttf", "C:/Windows/Fonts/arial.ttf"];
/** FFMPEG_PATH overrides the ffmpeg-static binary (e.g. a system ffmpeg). */
const FFMPEG = process.env.FFMPEG_PATH ?? (ffmpegPath as unknown as string);
if (!existsSync(FFMPEG)) throw new Error(`ffmpeg not found at ${FFMPEG}: set FFMPEG_PATH to an ffmpeg with libx264`);

/** Caption text, shown from the first step until the second (or the end). */
const CAPTIONS: { text: string; from: string; to?: string }[] = [
  { text: "4 members join across Base + Unichain", from: "joins", to: "round0" },
  { text: "Last payment → pot paid in ~2 s, no keeper", from: "round0", to: "round1" },
  { text: "Dayo misses → Reactive cron + collateral cover it", from: "round1", to: "round2" },
  { text: "Last payment → pot paid in ~2 s, no keeper", from: "round2", to: "final-members" },
  { text: "Dayo rejected everywhere, Efe accepted", from: "final-members", to: "final-verify" },
];

type Step = { name: string; t: number };
type Segment = { start: number; end: number; kind: "rest" | "wait" | "explorer"; speed: number };

const test = process.argv.includes("--test");
const log = JSON.parse(readFileSync(resolve(OUT, test ? "steps-test.json" : "steps.json"), "utf8")) as { video: string; steps: Step[] };
const input = resolve(OUT, log.video);
const output = resolve(OUT, test ? "ajochain-test.mp4" : "ajochain-demo.mp4");
const at = (name: string) => log.steps.find((s) => s.name === name)?.t;
const end = at("end") ?? log.steps.at(-1)!.t;

/** Pairs each `${open}<name>` step with the next `${close}<name>` step. */
function spans(open: string, close: string): [number, number][] {
  const out: [number, number][] = [];
  log.steps.forEach((s, i) => {
    if (!s.name.startsWith(open)) return;
    const name = s.name.slice(open.length);
    const match = log.steps.slice(i + 1).find((x) => x.name === `${close}${name}`);
    if (match) out.push([s.t, match.t]);
  });
  return out;
}

function segments(waitSpeed: number, restSpeed: number): Segment[] {
  const waitStart = at("round1-wait");
  const waitEnd = at("round1-settled");
  const wait: [number, number][] = waitStart !== undefined && waitEnd !== undefined ? [[waitStart, waitEnd]] : [];
  // Before the first join the hero only shows an empty circle.
  const firstView = at("view:dashboard");
  const joins = at("joins");
  const intro: [number, number][] = firstView !== undefined && joins !== undefined && joins > firstView ? [[firstView, joins]] : [];
  const fast = [...wait, ...intro, ...spans("load:", "view:")];
  // Explorer views are the evidence: always at normal speed.
  const slow = spans("view:", "view-end:");
  const inside = (t: number, list: [number, number][]) => list.some(([a, b]) => t >= a && t < b);

  const cuts = [...new Set([0, end, ...fast.flat(), ...slow.flat()])].filter((t) => t >= 0 && t <= end).sort((a, b) => a - b);
  const segs: Segment[] = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const [start, stop] = [cuts[i], cuts[i + 1]];
    const mid = (start + stop) / 2;
    const kind = inside(mid, slow) ? "explorer" : inside(mid, fast) ? "wait" : "rest";
    const speed = kind === "explorer" ? 1 : kind === "wait" ? waitSpeed : restSpeed;
    const prev = segs.at(-1);
    if (prev && prev.kind === kind) prev.end = stop;
    else segs.push({ start, end: stop, kind, speed });
  }
  return segs.filter((s) => s.end - s.start > 0.05);
}

const length = (segs: Segment[]) => segs.reduce((sum, s) => sum + (s.end - s.start) / s.speed, 0);

function fit(): Segment[] {
  let wait = WAIT_SPEED;
  let rest = 1;
  while (length(segments(wait, rest)) > TARGET_S && rest < MAX_REST_SPEED) rest = Math.round((rest + 0.05) * 100) / 100;
  while (length(segments(wait, rest)) > TARGET_S && wait < MAX_WAIT_SPEED) wait += 1;
  return segments(wait, rest);
}

/** Maps a time in the raw video to the output timeline. */
function outTime(t: number, segs: Segment[]): number {
  let out = 0;
  for (const s of segs) {
    if (t <= s.start) break;
    out += (Math.min(t, s.end) - s.start) / s.speed;
  }
  return out;
}

const esc = (path: string) => path.replace(/\\/g, "/").replace(/:/g, "\\:");

function filterGraph(segs: Segment[], withCaptions: boolean): string {
  const lines = [`[0:v]split=${segs.length}${segs.map((_, i) => `[s${i}]`).join("")};`];
  segs.forEach((s, i) => {
    lines.push(`[s${i}]trim=start=${s.start}:end=${s.end},setpts=(PTS-STARTPTS)/${s.speed}[v${i}];`);
  });
  lines.push(`${segs.map((_, i) => `[v${i}]`).join("")}concat=n=${segs.length}:v=1:a=0,fps=30[cat];`);

  let last = "cat";
  if (withCaptions) {
    const font = FONTS.find(existsSync);
    const dir = resolve(OUT, "captions");
    mkdirSync(dir, { recursive: true });
    CAPTIONS.forEach((c, i) => {
      const from = at(c.from);
      if (from === undefined) return;
      const to = (c.to ? at(c.to) : undefined) ?? end;
      const file = resolve(dir, `caption-${i}.txt`);
      writeFileSync(file, c.text, "utf8");
      const a = outTime(from, segs).toFixed(2);
      const b = outTime(to, segs).toFixed(2);
      lines.push(
        `[${last}]drawtext=fontfile='${esc(font!)}':textfile='${esc(file)}':fontsize=46:fontcolor=white:` +
          `box=1:boxcolor=black@0.8:boxborderw=22:x=(w-text_w)/2:y=h-150:enable='between(t,${a},${b})'[c${i}];`,
      );
      last = `c${i}`;
    });
  }
  lines.push(`[${last}]format=yuv420p[out]`);
  return lines.join("\n");
}

function encode(segs: Segment[], withCaptions: boolean): boolean {
  const script = resolve(OUT, "filter.txt");
  writeFileSync(script, filterGraph(segs, withCaptions));
  const args = ["-y", "-hide_banner", "-loglevel", "error", "-i", input, "-filter_complex_script", script, "-map", "[out]",
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-movflags", "+faststart", output];
  const run = spawnSync(FFMPEG, args, { encoding: "utf8" });
  if (run.status !== 0) console.error(run.stderr.split("\n").slice(-6).join("\n"));
  return run.status === 0;
}

const segs = fit();
console.log("Segments (raw start-end s, speed):");
for (const s of segs) console.log(`  ${s.start.toFixed(1)}-${s.end.toFixed(1)}  ${s.kind.padEnd(8)} x${s.speed}`);

let captions = true;
if (!encode(segs, true)) {
  console.log("drawtext failed: building without captions");
  captions = false;
  if (!encode(segs, false)) throw new Error("ffmpeg failed");
}
const seconds = length(segs);
console.log(`\n${output}`);
console.log(`duration ${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, "0")}, ` +
  `size ${(statSync(output).size / 1e6).toFixed(1)} MB, captions ${captions ? "on" : "off"}`);

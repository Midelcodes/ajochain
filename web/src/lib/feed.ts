import type { Address, Hex } from "viem";
import type { ChainEvent } from "../hooks/useLogs";
import type { ChainKey } from "./chains";
import { CHAINS } from "./chains";
import { nameOf, timeOfDay, usdc } from "./format";

export type Tone = "neutral" | "good" | "warn" | "pay";

export interface FeedItem {
  key: string;
  chain: ChainKey;
  title: string;
  detail: string;
  tone: Tone;
  txHash: Hex;
  time: number;
  /** "paid 2 s after the last contribution" */
  latency?: string;
}

interface Timing {
  roundDuration: number;
  grace: number;
  totalMembers: number;
}

interface Trigger {
  time: number;
  label: string;
}

const SETTLE_REASON = ["ALL_PAID", "DEADLINE"];
const n = (v: unknown) => Number(v as bigint);
const addr = (v: unknown) => v as Address;

/** Block timestamps have 1 s resolution and chain clocks differ by about a second, so <= 0 means "same second". */
function after(verb: string, at: number, trigger?: Trigger): string | undefined {
  if (!trigger) return undefined;
  const d = Math.round(at - trigger.time);
  return d <= 0 ? `${verb} in the same second as ${trigger.label}` : `${verb} ${d} s after ${trigger.label}`;
}

/**
 * Turns raw events from the vaults and AjoReactive into one timeline, newest first. Lasna events are kept only
 * for this circle (AjoReactive serves every registered circle); clock events are global and always kept.
 */
export function buildFeed(events: ChainEvent[], circleId: number, timing: Timing): FeedItem[] {
  // Clock events carry no circleId; keep only those from this circle's lifetime.
  const born = Math.min(...events.filter((e) => e.args?.circleId !== undefined && n(e.args.circleId) === circleId).map((e) => e.time));
  const mine = events
    .filter((e) => (e.args?.circleId === undefined ? e.time >= born : n(e.args.circleId) === circleId))
    .filter((e) => !["CallbackRequested", "LogIgnored", "RoundRepeatIgnored", "EthWithdrawn"].includes(e.eventName))
    .sort((a, b) => a.time - b.time || a.chain.localeCompare(b.chain) || Number(a.blockNumber - b.blockNumber) || a.logIndex - b.logIndex);

  // Pass 1: the moments latency is measured from.
  const joinAt = new Map<string, number>();
  const paidAt = new Map<string, number>();
  const lastPaid = new Map<number, number>();
  const settledAt = new Map<number, number>();
  const reason = new Map<number, string>();
  let lastJoin: number | undefined;
  let firstDeadline: number | undefined;
  for (const e of mine) {
    const a = e.args;
    if (e.eventName === "MemberJoined") {
      joinAt.set(addr(a.member).toLowerCase(), e.time);
      lastJoin = Math.max(lastJoin ?? 0, e.time);
    } else if (e.eventName === "Contributed") {
      const r = n(a.round);
      paidAt.set(`${r}:${addr(a.member).toLowerCase()}`, e.time);
      lastPaid.set(r, Math.max(lastPaid.get(r) ?? 0, e.time));
    } else if (e.chain === "lasna" && e.eventName === "CircleActivated") {
      firstDeadline = n(a.firstDeadline);
    } else if (e.eventName === "RoundSettled") {
      settledAt.set(n(a.round), e.time);
      reason.set(n(a.round), SETTLE_REASON[n(a.reason)]);
    }
  }
  /** Round r's deadline: firstDeadline, then the previous settle time + roundDuration (as AjoReactive sets it). */
  const deadlineOf = (r: number) =>
    r === 0 ? firstDeadline : settledAt.has(r - 1) ? settledAt.get(r - 1)! + timing.roundDuration : undefined;
  const closedBy = (r: number): Trigger | undefined => {
    const due = deadlineOf(r);
    if (reason.get(r) === "DEADLINE" && due !== undefined) return { time: due + timing.grace, label: "the grace period ended" };
    const last = lastPaid.get(r);
    return last !== undefined ? { time: last, label: "the last contribution" } : undefined;
  };
  const joined: Trigger | undefined = lastJoin !== undefined ? { time: lastJoin, label: "the last join" } : undefined;

  // Pass 2: one row per event.
  const items: FeedItem[] = [];
  for (const e of mine) {
    const a = e.args;
    const on = CHAINS[e.chain].name;
    const base = { key: e.key, chain: e.chain, txHash: e.txHash, time: e.time };
    const who = a.member !== undefined ? nameOf(addr(a.member)) : "";
    const r = a.round !== undefined ? n(a.round) : 0;
    const push = (title: string, detail: string, tone: Tone, latency?: string) =>
      items.push({ ...base, title, detail, tone, latency });

    switch (e.eventName) {
      case "MemberJoined":
        push(`${who} joined`, `Locked collateral in the ${on} vault`, "neutral");
        break;
      case "MemberRecorded": {
        const t = joinAt.get(addr(a.member).toLowerCase());
        push(`Collector seated ${who}`, `Payout turn ${n(a.count)} of ${timing.totalMembers}`, "neutral",
          after("recorded", e.time, t !== undefined ? { time: t, label: "the join" } : undefined));
        break;
      }
      case "CircleActivated":
        if (e.chain === "lasna") {
          push("Roster full: circle activated", `activate() requested on every vault. Round 1 closes at ${timeOfDay(n(a.firstDeadline))}`,
            "good", after("activated", e.time, joined));
        } else {
          push(`${CHAINS[e.chain].short} vault activated`, "Payout order stored, round 1 open", "good", after("activated", e.time, joined));
        }
        break;
      case "Contributed":
        push(`${who} paid round ${r + 1}`, `${usdc(a.amount as bigint)} mUSDC into the ${on} vault`, "neutral");
        break;
      case "ContributionCounted": {
        const t = paidAt.get(`${r}:${addr(a.member).toLowerCase()}`);
        push(`Collector counted ${who}`, `${n(a.paidCount)} of ${n(a.totalMembers)} paid in round ${r + 1}`, "neutral",
          after("counted", e.time, t !== undefined ? { time: t, label: "the payment" } : undefined));
        break;
      }
      case "RoundSettled": {
        const defaulters = (a.defaulters as Address[]).map(nameOf);
        const why = SETTLE_REASON[n(a.reason)] === "ALL_PAID"
          ? "Everyone paid"
          : defaulters.length ? `Deadline passed, unpaid: ${defaulters.join(", ")}` : "Deadline passed";
        push(`Round ${r + 1} settled`, `${why}. settleRound() requested on every vault for ${nameOf(addr(a.recipient))}`,
          defaulters.length ? "warn" : "good", after("settled", e.time, closedBy(r)));
        break;
      }
      case "DefaultCovered":
        push(`${who}'s share covered from collateral`, `${usdc(a.amount as bigint)} mUSDC moved into the round ${r + 1} pot on ${on}`,
          "warn", after("covered", e.time, closedBy(r)));
        break;
      case "DefaulterFlagged":
        push(`${who} flagged on ${CHAINS[e.chain].short}`, "Default recorded in this chain's shared reputation", "warn");
        break;
      case "ReputationFlagFailed":
        push(`Could not flag ${who}`, `The ${on} reputation contract refused the write`, "warn");
        break;
      case "PotPaid":
        push(`Pot paid to ${nameOf(addr(a.recipient))}`, `${usdc(a.amount as bigint)} mUSDC on ${on}, round ${r + 1}`, "pay",
          after("paid", e.time, closedBy(r)));
        break;
      case "JoinRefunded":
        push(`${who} refunded`, `${usdc(a.amount as bigint)} mUSDC collateral returned: not in the payout order on ${on}`, "neutral");
        break;
      case "CollateralRefunded":
        push(`Collateral returned to ${who}`, `${usdc(a.amount as bigint)} mUSDC on ${on}`, "good");
        break;
      case "CircleCompleted":
        push(e.chain === "lasna" ? "Circle completed" : `${CHAINS[e.chain].short} vault closed`,
          e.chain === "lasna" ? "Every member received the pot once" : "Remaining collateral refunded", "good");
        break;
      case "ClockStarted":
        push("Clock started", "Subscribed to CRON10: deadlines are checked about every 10 s", "neutral");
        break;
      case "ClockStopped":
        push("Clock stopped", "No live circle left, CRON10 unsubscribed", "neutral");
        break;
      case "ClockToggleFailed":
        push("Clock toggle failed", "Subscribing from react() failed; the owner fallback applies", "warn");
        break;
      case "CircleRegistered":
        push(`Circle ${circleId} registered`, "Collector subscribed to MemberJoined and Contributed on its vaults", "neutral");
        break;
    }
  }
  return items.reverse();
}

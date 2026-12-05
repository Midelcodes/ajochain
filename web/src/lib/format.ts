import { formatUnits, type Address } from "viem";
import { generated } from "../config";

const MEMBERS: Record<string, { name: string; home: string }> = generated.members;

export const short = (address: string) => `${address.slice(0, 6)}…${address.slice(-4)}`;

/** Demo name for a known member address, else the short address. */
export const nameOf = (address: Address | string) => MEMBERS[address.toLowerCase()]?.name ?? short(address);
export const knownHome = (address: Address | string) => MEMBERS[address.toLowerCase()]?.home;

/** mUSDC has 6 decimals. */
export function usdc(amount: bigint): string {
  const n = Number(formatUnits(amount, 6));
  return n.toLocaleString("en-US", { maximumFractionDigits: 2 });
}

/** 3:05, or 1:02:09 past an hour. */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

export const timeOfDay = (unix: number) =>
  new Date(unix * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });

export function ago(unix: number, now: number): string {
  const s = Math.max(0, Math.round(now - unix));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

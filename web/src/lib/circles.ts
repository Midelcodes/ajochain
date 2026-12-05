import type { Address } from "viem";
import { generated } from "../config";
import type { DestKey } from "./chains";

export interface VaultCfg {
  chain: DestKey;
  address: Address;
  token: Address;
  /** Default record this vault reads and writes; circles on one chain may use different ones. */
  reputation: Address;
  startBlock: number;
}

export interface CircleCfg {
  id: number;
  plan: string;
  registered: boolean;
  size: number;
  vaults: VaultCfg[];
}

/** Newest registration first (see scripts/src/webconfig.ts). */
export const CIRCLES = generated.circles as unknown as CircleCfg[];
export const REGISTERED = CIRCLES.filter((c) => c.registered);
export const REACTIVE = generated.reactive as { address: Address; startBlock: number };

export const PLAN_LABEL: Record<string, string> = {
  main: "Demo circle",
  proof: "Proof run",
  reputation: "Reputation check",
  circle: "Circle",
};

/** `?circle=<id>` if it names a registered circle, else the latest registered one. */
export function initialCircleId(): number {
  const asked = Number(new URLSearchParams(window.location.search).get("circle"));
  return REGISTERED.some((c) => c.id === asked) ? asked : generated.featured;
}

export const circleById = (id: number) => CIRCLES.find((c) => c.id === id)!;

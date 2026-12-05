/**
 * Compiled artifacts (from `forge build`) and the deployments record (deployments/testnet.json).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { Abi, Address, Hex } from "viem";
import { ROOT, type ChainKey, type DestKey } from "./config.js";

export type ContractName = "AjoReactive" | "AjoCircle" | "AjoReputation" | "MockUSDC";

export function artifact(name: ContractName): { abi: Abi; bytecode: Hex } {
  const path = resolve(ROOT, "contracts/out", `${name}.sol`, `${name}.json`);
  if (!existsSync(path)) throw new Error(`${path} not found: run \`forge build\` in contracts/ first`);
  const json = JSON.parse(readFileSync(path, "utf8"));
  return { abi: json.abi as Abi, bytecode: json.bytecode.object as Hex };
}

export const abi = {
  reactive: artifact("AjoReactive").abi,
  circle: artifact("AjoCircle").abi,
  reputation: artifact("AjoReputation").abi,
  token: artifact("MockUSDC").abi,
};

export interface ChainDeployment {
  MockUSDC?: Address;
  AjoReputation?: Address;
  /** circleId => AjoCircle vault */
  circles: Record<string, Address>;
}

export interface Deployments {
  lasna: { AjoReactive?: Address };
  base: ChainDeployment;
  unichain: ChainDeployment;
  /** circle ids registered on AjoReactive */
  registered: string[];
  /** label => setup transaction, for docs */
  txs: Record<string, { chain: ChainKey; hash: Hex }>;
}

const FILE = resolve(ROOT, "deployments/testnet.json");

export function loadDeployments(): Deployments {
  if (!existsSync(FILE)) {
    return { lasna: {}, base: { circles: {} }, unichain: { circles: {} }, registered: [], txs: {} };
  }
  return JSON.parse(readFileSync(FILE, "utf8"));
}

export function saveDeployments(d: Deployments): void {
  mkdirSync(dirname(FILE), { recursive: true });
  writeFileSync(FILE, `${JSON.stringify(d, null, 2)}\n`);
}

export function requireAddress(value: Address | undefined, what: string): Address {
  if (!value) throw new Error(`${what} is not deployed yet (see deployments/testnet.json)`);
  return value;
}

export function vaultOf(d: Deployments, chain: DestKey, circleId: bigint): Address {
  return requireAddress(d[chain].circles[circleId.toString()], `AjoCircle ${circleId} on ${chain}`);
}

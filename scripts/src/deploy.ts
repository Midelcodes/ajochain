/**
 * Idempotent testnet deployment. Every step is skipped when deployments/testnet.json already has it.
 *
 *   npm run deploy -- proof        AjoReactive (Lasna) + Base infra + proof vault (circle 10) + register
 *   npm run deploy -- main         Unichain infra + circle 1 vaults on Base and Unichain + register
 *   npm run deploy -- reputation   circle 2 vault on Base, sharing Base's AjoReputation (not registered)
 *
 * Env overrides: REACTIVE_FUNDING (lREACT sent to AjoReactive, default 2), VAULT_FUNDING (ETH per vault,
 * default 0.005).
 */
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { formatEther, parseEther, type Address, type Hex } from "viem";
import {
  CALLBACK_PROXY,
  CIRCLES,
  GRACE_SECONDS,
  ROOT,
  ROUND_DURATION,
  CONTRIBUTION,
  addressUrl,
  collateralFor,
  pub,
  txUrl,
  wallet,
  type ChainKey,
  type CirclePlan,
  type DestKey,
} from "./lib/config.js";
import {
  abi,
  artifact,
  loadDeployments,
  requireAddress,
  saveDeployments,
  type ContractName,
  type Deployments,
} from "./lib/contracts.js";

const REACTIVE_FUNDING = parseEther(process.env.REACTIVE_FUNDING ?? "2");
const VAULT_FUNDING = parseEther(process.env.VAULT_FUNDING ?? "0.005");

const d: Deployments = loadDeployments();

async function deploy(chain: ChainKey, name: ContractName, args: unknown[], value = 0n, label = `deploy ${name} on ${chain}`): Promise<Address> {
  const { abi: contractAbi, bytecode } = artifact(name);
  const w = wallet(chain, "deployer");
  const hash = await w.deployContract({ abi: contractAbi, bytecode, args, value, chain: w.chain, account: w.account });
  const receipt = await pub(chain).waitForTransactionReceipt({ hash });
  if (receipt.status !== "success" || !receipt.contractAddress) throw new Error(`${name} deploy failed: ${hash}`);
  console.log(`  ${name} on ${chain}: ${receipt.contractAddress}\n    ${txUrl(chain, hash)}`);
  return receipt.contractAddress;
}

async function send(chain: ChainKey, label: string, address: Address, contractAbi: typeof abi.reactive,
  functionName: string, args: unknown[]): Promise<Hex> {
  const w = wallet(chain, "deployer");
  const { request } = await pub(chain).simulateContract({ address, abi: contractAbi, functionName, args, account: w.account });
  const hash = await w.writeContract(request);
  const receipt = await pub(chain).waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`${label} failed: ${hash}`);
  console.log(`  ${label}\n    ${txUrl(chain, hash)}`);
  d.txs[label] = { chain, hash };
  return hash;
}

async function ensureProxyHasCode(chain: DestKey): Promise<void> {
  const code = await pub(chain).getCode({ address: CALLBACK_PROXY[chain] });
  if (!code || code === "0x") throw new Error(`Callback proxy ${CALLBACK_PROXY[chain]} has no code on ${chain}`);
}

async function ensureReactive(): Promise<Address> {
  if (!d.lasna.AjoReactive) {
    console.log(`Deploying AjoReactive with ${formatEther(REACTIVE_FUNDING)} lREACT`);
    d.lasna.AjoReactive = await deploy("lasna", "AjoReactive", [], REACTIVE_FUNDING);
    saveDeployments(d);
  }
  return d.lasna.AjoReactive;
}

async function ensureInfra(chain: DestKey): Promise<void> {
  if (!d[chain].MockUSDC) {
    d[chain].MockUSDC = await deploy(chain, "MockUSDC", []);
    saveDeployments(d);
  }
  if (!d[chain].AjoReputation) {
    d[chain].AjoReputation = await deploy(chain, "AjoReputation", []);
    saveDeployments(d);
  }
}

async function ensureVault(chain: DestKey, circleId: bigint, totalMembers: number): Promise<Address> {
  const key = circleId.toString();
  if (!d[chain].circles[key]) {
    await ensureProxyHasCode(chain);
    const reactive = requireAddress(d.lasna.AjoReactive, "AjoReactive");
    const token = requireAddress(d[chain].MockUSDC, `MockUSDC on ${chain}`);
    const reputation = requireAddress(d[chain].AjoReputation, `AjoReputation on ${chain}`);
    console.log(`Deploying AjoCircle ${circleId} on ${chain} with ${formatEther(VAULT_FUNDING)} ETH`);
    const args = [CALLBACK_PROXY[chain], reactive, token, reputation, circleId, CONTRIBUTION,
      collateralFor(totalMembers), BigInt(totalMembers)];
    d[chain].circles[key] = await deploy(chain, "AjoCircle", args, VAULT_FUNDING, `deploy AjoCircle ${circleId} on ${chain}`);
    saveDeployments(d);
    await send(chain, `addWriter ${chain} circle ${circleId}`, reputation, abi.reputation, "addWriter",
      [d[chain].circles[key]]);
    saveDeployments(d);
  }
  return d[chain].circles[key];
}

async function ensureRegistered(plan: CirclePlan): Promise<void> {
  const { id, slots, members } = CIRCLES[plan];
  if (d.registered.includes(id.toString())) return;
  const reactive = requireAddress(d.lasna.AjoReactive, "AjoReactive");
  const chainIds = [0n, 0n];
  const circles: Address[] = ["0x0000000000000000000000000000000000000000", "0x0000000000000000000000000000000000000000"];
  slots.forEach((slot, i) => {
    chainIds[i] = BigInt(pub(slot).chain!.id);
    circles[i] = requireAddress(d[slot].circles[id.toString()], `AjoCircle ${id} on ${slot}`);
  });
  const n = BigInt(members.length);
  await send("lasna", `registerCircle ${id}`, reactive, abi.reactive, "registerCircle",
    [id, chainIds, circles, n, ROUND_DURATION, GRACE_SECONDS, n]);
  d.registered.push(id.toString());
  saveDeployments(d);
}

function writeAddressesDoc(): void {
  const rows: string[] = [];
  const row = (chain: ChainKey, name: string, address?: Address) => {
    if (address) rows.push(`| ${chain} | ${name} | [\`${address}\`](${addressUrl(chain, address)}) |`);
  };
  row("lasna", "AjoReactive", d.lasna.AjoReactive);
  for (const chain of ["base", "unichain"] as const) {
    row(chain, "MockUSDC", d[chain].MockUSDC);
    row(chain, "AjoReputation", d[chain].AjoReputation);
    for (const [id, address] of Object.entries(d[chain].circles)) row(chain, `AjoCircle (circle ${id})`, address);
  }
  const txs = Object.entries(d.txs).map(
    ([label, { chain, hash }]) => `| ${label} | [\`${hash.slice(0, 18)}…\`](${txUrl(chain, hash)}) |`,
  );
  const doc = [
    "# Deployed addresses",
    "",
    "Generated by `npm run deploy` from `deployments/testnet.json`.",
    "",
    "| Chain | Contract | Address |",
    "|---|---|---|",
    ...rows,
    "",
    "Callback proxies: Base Sepolia `" + CALLBACK_PROXY.base + "`, Unichain Sepolia `" + CALLBACK_PROXY.unichain + "`.",
    "",
    "## Setup transactions",
    "",
    "| Step | Tx |",
    "|---|---|",
    ...txs,
    "",
  ].join("\n");
  writeFileSync(resolve(ROOT, "docs/ADDRESSES.md"), doc);
}

async function main() {
  const plan = process.argv[2] as CirclePlan | undefined;
  if (!plan || !(plan in CIRCLES)) throw new Error("Usage: npm run deploy -- <proof|main|reputation>");
  const { id, slots, members } = CIRCLES[plan];

  await ensureReactive();
  for (const chain of slots) {
    await ensureInfra(chain);
    await ensureVault(chain, id, members.length);
  }
  if (plan !== "reputation") await ensureRegistered(plan);

  writeAddressesDoc();
  console.log(`\nDone: ${plan}. Addresses in deployments/testnet.json and docs/ADDRESSES.md`);
}

main().catch((err) => {
  console.error(`\nDeploy failed: ${(err as Error).message.split("\n")[0]}`);
  process.exitCode = 1;
});

/**
 * Idempotent testnet deployment. Every step is skipped when deployments/testnet.json already has it.
 *
 *   npm run deploy -- proof        AjoReactive (Lasna) + Base infra + proof vault (circle 10) + register
 *   npm run deploy -- main         Unichain infra + circle 1 vaults on Base and Unichain + register
 *   npm run deploy -- reputation   circle 2 vault on Base, sharing Base's AjoReputation (not registered)
 *   npm run deploy -- clean        fresh AjoReputation on both chains + circle 3 vaults + register (90 s rounds)
 *   npm run deploy -- cleanGate    circle 4 vault on Base sharing circle 3's fresh Base AjoReputation
 *
 * Env overrides: REACTIVE_FUNDING (lREACT sent to AjoReactive, default 2), VAULT_FUNDING (ETH per vault,
 * default 0.005).
 */
import { formatEther, parseEther, type Address, type Hex } from "viem";
import {
  CALLBACK_PROXY,
  CIRCLES,
  GRACE_SECONDS,
  CONTRIBUTION,
  collateralFor,
  pub,
  txUrl,
  wallet,
  type ChainKey,
  type CirclePlan,
  type DestKey,
  type ReputationKey,
} from "./lib/config.js";
import {
  abi,
  artifact,
  loadDeployments,
  reputationOf,
  requireAddress,
  saveDeployments,
  writeAddressesDoc,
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
  d.txs[label] = { chain, hash };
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

async function ensureInfra(chain: DestKey, reputation: ReputationKey): Promise<void> {
  if (!d[chain].MockUSDC) {
    d[chain].MockUSDC = await deploy(chain, "MockUSDC", []);
    saveDeployments(d);
  }
  if (reputation === "v1" && !d[chain].AjoReputation) {
    d[chain].AjoReputation = await deploy(chain, "AjoReputation", []);
    saveDeployments(d);
  }
  if (reputation === "clean" && !d[chain].AjoReputationClean) {
    d[chain].AjoReputationClean = await deploy(chain, "AjoReputation", [], 0n, `deploy AjoReputation (clean) on ${chain}`);
    saveDeployments(d);
  }
}

async function ensureVault(chain: DestKey, circleId: bigint, totalMembers: number, repKey: ReputationKey): Promise<Address> {
  const key = circleId.toString();
  if (!d[chain].circles[key]) {
    await ensureProxyHasCode(chain);
    const reactive = requireAddress(d.lasna.AjoReactive, "AjoReactive");
    const token = requireAddress(d[chain].MockUSDC, `MockUSDC on ${chain}`);
    const reputation = reputationOf(d, chain, repKey);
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
  const { id, slots, members, roundDuration } = CIRCLES[plan];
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
    [id, chainIds, circles, n, roundDuration, GRACE_SECONDS, n]);
  d.registered.push(id.toString());
  saveDeployments(d);
}

async function main() {
  const plan = process.argv[2] as CirclePlan | undefined;
  if (!plan || !(plan in CIRCLES)) throw new Error(`Usage: npm run deploy -- <${Object.keys(CIRCLES).join("|")}>`);
  const { id, slots, members } = CIRCLES[plan];

  await ensureReactive();
  for (const chain of slots) {
    await ensureInfra(chain, CIRCLES[plan].reputation);
    await ensureVault(chain, id, members.length, CIRCLES[plan].reputation);
  }
  if (CIRCLES[plan].registered) await ensureRegistered(plan);

  writeAddressesDoc(d);
  console.log(`\nDone: ${plan}. Addresses in deployments/testnet.json and docs/ADDRESSES.md`);
}

main().catch((err) => {
  console.error(`\nDeploy failed: ${(err as Error).message.split("\n")[0]}`);
  process.exitCode = 1;
});

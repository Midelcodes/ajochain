/**
 * Demo runner. Members act; AjoReactive on Lasna and the callbacks do everything else. The runner only watches
 * and records the loop (origin tx -> Lasna reactive tx -> callback) into deployments/runs and docs/.
 *
 *   npm run demo -- proof                    circle 10 on Base: Ada and Bola, everyone pays
 *   npm run demo -- main [--skip dayo:1]     circle 1 on Base + Unichain; --skip makes a member miss a round
 *   npm run demo -- reputation [--send]      Dayo tries to join circle 2 on Base (expects HasDefaults)
 *   npm run demo -- status <plan>            print the circle's state
 *
 * Before each step it checks every vault's ETH float and proxy debt and AjoReactive's lREACT balance and debt,
 * and stops if any is too low.
 */
import { BaseError, ContractFunctionRevertedError, formatEther, parseEther, type Address, type Hex } from "viem";
import {
  CIRCLES,
  DEBT_ABI,
  GRACE_SECONDS,
  CALLBACK_PROXY,
  CONTRIBUTION,
  HOME,
  SYSTEM_CONTRACT,
  account,
  collateralFor,
  pub,
  sleep,
  txUrl,
  wallet,
  type ChainKey,
  type CirclePlan,
  type DestKey,
  type MemberName,
} from "./lib/config.js";
import { abi, loadDeployments, requireAddress, vaultOf } from "./lib/contracts.js";
import { saveRun, timings, writeReports, type LoopStep, type Run, type TxRef } from "./lib/report.js";

const MIN_VAULT_ETH = parseEther("0.0005");
const MIN_REACTIVE_LREACT = parseEther("0.2");
const MIN_MEMBER_GAS = parseEther("0.0002");
const POLL_MS = 3_000;
const CALLBACK_TIMEOUT_S = 300;
const PHASE_ACTIVE = 1;

const d = loadDeployments();
const reactive = requireAddress(d.lasna.AjoReactive, "AjoReactive");

type Args = Record<string, unknown>;
type State = { phase: number; round: bigint; deadline: bigint };

// ------------------------------------------------------------------ checks

async function checkHealth(id: bigint, slots: readonly DestKey[]): Promise<void> {
  const problems: string[] = [];
  const lasna = pub("lasna");
  const rBalance = await lasna.getBalance({ address: reactive });
  const rDebt = await lasna.readContract({ address: SYSTEM_CONTRACT, abi: DEBT_ABI, functionName: "debt", args: [reactive] });
  if (rBalance < MIN_REACTIVE_LREACT) problems.push(`AjoReactive has ${formatEther(rBalance)} lREACT (npm run fund -- reactive 1)`);
  if (rDebt > 0n) problems.push(`AjoReactive owes ${formatEther(rDebt)} lREACT (top up, then call coverDebt())`);

  for (const chain of slots) {
    const vault = vaultOf(d, chain, id);
    const balance = await pub(chain).getBalance({ address: vault });
    const debt = await pub(chain).readContract({ address: CALLBACK_PROXY[chain], abi: DEBT_ABI, functionName: "debt", args: [vault] });
    if (balance < MIN_VAULT_ETH) problems.push(`vault on ${chain} has ${formatEther(balance)} ETH (npm run fund -- vault ${chain} ${id} 0.005)`);
    if (debt > 0n) problems.push(`vault on ${chain} owes the proxy ${formatEther(debt)} ETH (top up, then call coverDebt())`);
  }
  if (problems.length) throw new Error(`Health check failed:\n  - ${problems.join("\n  - ")}`);
}

// ------------------------------------------------------------ chain helpers

async function act(chain: DestKey, who: MemberName, address: Address, functionName: string, args: unknown[] = []): Promise<TxRef> {
  const w = wallet(chain, who);
  const { request } = await pub(chain).simulateContract({
    address, abi: functionName === "approve" || functionName === "faucet" ? abi.token : abi.circle,
    functionName, args, account: w.account,
  });
  const hash = await w.writeContract(request);
  const receipt = await pub(chain).waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`${who} ${functionName} reverted: ${hash}`);
  const block = await pub(chain).getBlock({ blockNumber: receipt.blockNumber });
  console.log(`  ${who.padEnd(5)} ${functionName.padEnd(10)} ${txUrl(chain, hash)}`);
  return { chain, hash, time: Number(block.timestamp), member: who };
}

/** The Lasna reactive tx that recorded each origin tx, found by its event. */
async function lasnaReactions(origins: TxRef[], eventName: string, args: (member: Address) => Args,
  fromBlock: bigint): Promise<(TxRef | undefined)[]> {
  const found: (TxRef | undefined)[] = [];
  for (const o of origins) {
    found.push(await findEvent("lasna", reactive, eventName, args(account(o.member as MemberName).address), fromBlock));
  }
  return found;
}

async function stateOf(chain: DestKey, vault: Address): Promise<State> {
  const [phase, round, deadline] = (await pub(chain).readContract({
    address: vault, abi: abi.circle, functionName: "getState",
  })) as [number, bigint, bigint, bigint, bigint];
  return { phase, round, deadline };
}

async function waitFor(what: string, timeoutS: number, done: () => Promise<boolean>): Promise<void> {
  const start = Date.now();
  process.stdout.write(`  waiting for ${what} `);
  while (!(await done())) {
    if ((Date.now() - start) / 1000 > timeoutS) throw new Error(`Timed out after ${timeoutS} s waiting for ${what}`);
    process.stdout.write(".");
    await sleep(POLL_MS);
  }
  console.log(` ${Math.round((Date.now() - start) / 1000)} s`);
}

async function findEvent(chain: ChainKey, address: Address, eventName: string, args: Args, fromBlock: bigint,
  note?: (a: Args) => string): Promise<TxRef | undefined> {
  const contractAbi = chain === "lasna" ? abi.reactive : abi.circle;
  const logs = await pub(chain).getContractEvents({ address, abi: contractAbi, eventName, args, fromBlock });
  const log = logs.at(-1);
  if (!log) return undefined;
  const block = await pub(chain).getBlock({ blockNumber: log.blockNumber! });
  return { chain, hash: log.transactionHash!, time: Number(block.timestamp), note: note?.((log as unknown as { args: Args }).args) };
}

async function startBlocks(slots: readonly DestKey[]): Promise<Record<ChainKey, bigint>> {
  const blocks = { lasna: await pub("lasna").getBlockNumber() } as Record<ChainKey, bigint>;
  for (const chain of slots) blocks[chain] = await pub(chain).getBlockNumber();
  return blocks;
}

function report(step: LoopStep): void {
  const t = timings(step);
  if (step.lasna) console.log(`  Lasna  react      ${txUrl("lasna", step.lasna.hash)}  (+${t.toLasna} s)`);
  step.callbacks.forEach((c, i) => console.log(`  ${c.chain.padEnd(6)} callback   ${txUrl(c.chain, c.hash)}  (+${t.toCallbacks[i]} s) ${c.note ?? ""}`));
}

// ----------------------------------------------------------------- phases

async function prepareMembers(id: bigint, members: readonly MemberName[]): Promise<void> {
  const need = collateralFor(members.length) + BigInt(members.length) * CONTRIBUTION;
  for (const m of members) {
    const chain = HOME[m];
    const who = account(m).address;
    const token = requireAddress(d[chain].MockUSDC, `MockUSDC on ${chain}`);
    const vault = vaultOf(d, chain, id);
    const gas = await pub(chain).getBalance({ address: who });
    if (gas < MIN_MEMBER_GAS) throw new Error(`${m} has ${formatEther(gas)} ETH on ${chain} (npm run fund -- members)`);
    const balance = (await pub(chain).readContract({ address: token, abi: abi.token, functionName: "balanceOf", args: [who] })) as bigint;
    if (balance < need) await act(chain, m, token, "faucet");
    const allowance = (await pub(chain).readContract({ address: token, abi: abi.token, functionName: "allowance", args: [who, vault] })) as bigint;
    if (allowance < need) await act(chain, m, token, "approve", [vault, 2n ** 256n - 1n]);
  }
}

async function joinPhase(id: bigint, slots: readonly DestKey[], members: readonly MemberName[]): Promise<LoopStep> {
  console.log("\nJoin");
  const from = await startBlocks(slots);
  const origins: TxRef[] = [];
  for (const m of members) {
    const chain = HOME[m];
    const vault = vaultOf(d, chain, id);
    const joined = await pub(chain).readContract({ address: vault, abi: abi.circle, functionName: "hasJoined", args: [account(m).address] });
    if (!joined) origins.push(await act(chain, m, vault, "join"));
  }
  await waitFor("activate() on every vault", CALLBACK_TIMEOUT_S, async () => {
    for (const chain of slots) if ((await stateOf(chain, vaultOf(d, chain, id))).phase < PHASE_ACTIVE) return false;
    return true;
  });
  const step: LoopStep = { label: "Roster full -> activate", origins, callbacks: [] };
  step.lasna = await findEvent("lasna", reactive, "CircleActivated", { circleId: id }, from.lasna);
  step.reactions = await lasnaReactions(origins, "MemberRecorded", (member) => ({ circleId: id, member }), from.lasna);
  for (const chain of slots) {
    const cb = await findEvent(chain, vaultOf(d, chain, id), "CircleActivated", { circleId: id }, from[chain]);
    if (cb) step.callbacks.push(cb);
  }
  report(step);
  return step;
}

async function roundPhase(id: bigint, slots: readonly DestKey[], members: readonly MemberName[], round: bigint,
  skip?: { member: MemberName; round: bigint }): Promise<LoopStep> {
  console.log(`\nRound ${round}`);
  await checkHealth(id, slots);
  const from = await startBlocks(slots);
  const origins: TxRef[] = [];
  for (const m of members) {
    if (skip && skip.member === m && skip.round === round) {
      console.log(`  ${m.padEnd(5)} skips this round`);
      continue;
    }
    const chain = HOME[m];
    const vault = vaultOf(d, chain, id);
    const paid = await pub(chain).readContract({ address: vault, abi: abi.circle, functionName: "hasContributed", args: [round, account(m).address] });
    if (!paid) origins.push(await act(chain, m, vault, "contribute"));
  }

  const missed = skip?.round === round;
  const { deadline } = await stateOf(slots[0], vaultOf(d, slots[0], id));
  const timeout = missed ? Number(deadline + GRACE_SECONDS) - Math.floor(Date.now() / 1000) + CALLBACK_TIMEOUT_S : CALLBACK_TIMEOUT_S;
  await waitFor(missed ? "the CRON clock to close the round after deadline + grace" : "settleRound() on every vault", timeout,
    async () => {
      for (const chain of slots) if ((await stateOf(chain, vaultOf(d, chain, id))).round <= round) return false;
      return true;
    });

  const step: LoopStep = {
    label: missed ? `Round ${round}: deadline, ${skip!.member} defaults` : `Round ${round}: last payment -> pot paid`,
    origins, callbacks: [], dueAt: missed ? Number(deadline + GRACE_SECONDS) : undefined,
  };
  step.lasna = await findEvent("lasna", reactive, "RoundSettled", { circleId: id, round }, from.lasna,
    (a) => `${["ALL_PAID", "DEADLINE"][Number(a.reason)]}`);
  step.reactions = await lasnaReactions(origins, "ContributionCounted", (member) => ({ circleId: id, round, member }),
    from.lasna);
  for (const chain of slots) {
    const vault = vaultOf(d, chain, id);
    const cb = await findEvent(chain, vault, "PotPaid", { circleId: id, round }, from[chain],
      (a) => `(${Number(a.amount as bigint) / 1e6} mUSDC to ${String(a.recipient).slice(0, 8)}…)`);
    const covered = missed ? await findEvent(chain, vault, "DefaultCovered", { circleId: id, round }, from[chain],
      (a) => `incl. ${Number(a.amount as bigint) / 1e6} mUSDC from ${String(a.member).slice(0, 8)}…'s collateral`) : undefined;
    if (cb && covered) cb.note = `${cb.note} ${covered.note}`;
    if (cb) step.callbacks.push(cb);
  }
  report(step);
  return step;
}

async function reputationDemo(send: boolean): Promise<void> {
  const id = CIRCLES.reputation.id;
  const vault = vaultOf(d, "base", id);
  const token = requireAddress(d.base.MockUSDC, "MockUSDC on base");
  const dayo = account("dayo").address;
  const record = await pub("base").readContract({ address: requireAddress(d.base.AjoReputation, "AjoReputation"),
    abi: abi.reputation, functionName: "defaults", args: [dayo] });
  console.log(`Dayo's default record on Base: ${record}`);
  const balance = (await pub("base").readContract({ address: token, abi: abi.token, functionName: "balanceOf", args: [dayo] })) as bigint;
  if (balance < collateralFor(4)) await act("base", "dayo", token, "faucet");
  await act("base", "dayo", token, "approve", [vault, 2n ** 256n - 1n]);

  try {
    await pub("base").simulateContract({ address: vault, abi: abi.circle, functionName: "join", account: account("dayo") });
    console.log("  join would succeed: Dayo has no default record on Base yet");
  } catch (err) {
    const revert = err instanceof BaseError ? err.walk((e) => e instanceof ContractFunctionRevertedError) : undefined;
    const data = (revert as ContractFunctionRevertedError | undefined)?.data;
    console.log(`  join reverts: ${data?.errorName}(${data?.args?.join(", ")})`);
  }
  if (send) {
    const w = wallet("base", "dayo");
    const hash: Hex = await w.writeContract({ address: vault, abi: abi.circle, functionName: "join", gas: 200_000n, chain: w.chain, account: w.account });
    const receipt = await pub("base").waitForTransactionReceipt({ hash });
    const block = await pub("base").getBlock({ blockNumber: receipt.blockNumber });
    console.log(`  on-chain attempt: ${receipt.status} ${txUrl("base", hash)}`);
    const attempt: TxRef = { chain: "base", hash, time: Number(block.timestamp), member: "dayo",
      note: `(${receipt.status}: HasDefaults(${record}))` };
    saveRun({ plan: "reputation", circleId: id.toString(), startedAt: new Date().toISOString(),
      steps: [{ label: "Dayo joins circle 2 on Base after defaulting in circle 1", origins: [attempt], callbacks: [] }] });
    writeReports();
  }
}

async function status(plan: CirclePlan): Promise<void> {
  const { id, slots } = CIRCLES[plan];
  for (const chain of slots) {
    const s = await stateOf(chain, vaultOf(d, chain, id));
    console.log(`${chain}: phase ${s.phase}, round ${s.round}, deadline ${s.deadline}`);
  }
  if (plan !== "reputation") await checkHealth(id, slots).then(() => console.log("health: ok"));
}

// ------------------------------------------------------------------- main

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  if (command === "reputation") return reputationDemo(rest.includes("--send"));
  if (command === "status") return status(rest[0] as CirclePlan);
  if (command !== "proof" && command !== "main") throw new Error("Usage: npm run demo -- <proof|main|reputation|status>");

  const { id, slots, members } = CIRCLES[command];
  const skipArg = rest[rest.indexOf("--skip") + 1];
  const skip = rest.includes("--skip")
    ? { member: skipArg.split(":")[0] as MemberName, round: BigInt(skipArg.split(":")[1]) }
    : undefined;

  const run: Run = { plan: command, circleId: id.toString(), startedAt: new Date().toISOString(), steps: [] };
  const persist = () => {
    saveRun(run);
    writeReports();
  };

  try {
    await checkHealth(id, slots);
    await prepareMembers(id, members);
    const s0 = await stateOf(slots[0], vaultOf(d, slots[0], id));
    if (s0.phase < PHASE_ACTIVE) run.steps.push(await joinPhase(id, slots, members));
    persist();
    const startRound = (await stateOf(slots[0], vaultOf(d, slots[0], id))).round;
    for (let r = startRound; r < BigInt(members.length); r++) {
      run.steps.push(await roundPhase(id, slots, members, r, skip));
      persist();
    }
    console.log("\nCircle complete. Loop hashes in docs/LOOP_TXS.md, timings in docs/LATENCY.md");
  } finally {
    if (run.steps.length) persist();
  }
}

main().catch((err) => {
  console.error(`\nDemo stopped: ${(err as Error).message}`);
  process.exitCode = 1;
});

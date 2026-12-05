/**
 * Demo runner. Members act; AjoReactive on Lasna and the callbacks do everything else. The runner only watches
 * and records the loop (origin tx -> Lasna reactive tx -> callback) into deployments/runs and docs/.
 *
 *   npm run demo -- proof                    circle 10 on Base: Ada and Bola, everyone pays
 *   npm run demo -- main [--skip dayo:1]     circle 1 on Base + Unichain; --skip makes a member miss a round
 *   npm run demo -- reputation               Dayo tries to join circle 2 on Base (expects HasDefaults)
 *   npm run demo -- prepare clean            one-off setup for the recorded run: mint + approve for every wallet
 *   npm run demo -- clean --skip dayo:1      the recorded run: circle 3 (fresh wallets, 90 s rounds), then Dayo
 *                                            is refused and Efe accepted by circle 4, which shares its reputation
 *   npm run demo -- status <plan>            print the circle's state
 *   npm run demo -- recover-round <plan> <round> [--skip a,b] <originTx...>
 *                                            rebuild a settled round's record from its origin txs and events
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
  addressUrl,
  txUrl,
  useWalletSet,
  wallet,
  type ChainKey,
  type CirclePlan,
  type DestKey,
  type MemberName,
} from "./lib/config.js";
import { abi, loadDeployments, reputationOf, requireAddress, vaultOf } from "./lib/contracts.js";
import { blockOf, blockTime, findEvent, type Args } from "./lib/observe.js";
import { latestRun, saveRun, timings, writeReports, type LoopStep, type Run, type TxRef } from "./lib/report.js";

const MIN_VAULT_ETH = parseEther("0.0005");
const MIN_REACTIVE_LREACT = parseEther("0.2");
const MIN_MEMBER_GAS = parseEther("0.0002");
const POLL_MS = 3_000;
const CALLBACK_TIMEOUT_S = 300;
const PHASE_ACTIVE = 1;
/** Fixed gas for gate joins, so a join that will revert is still sent and visible on-chain. */
const GATE_JOIN_GAS = 250_000n;

const d = loadDeployments();
const reactive = requireAddress(d.lasna.AjoReactive, "AjoReactive");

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
  const time = await blockTime(chain, receipt.blockNumber);
  console.log(`  ${who.padEnd(5)} ${functionName.padEnd(10)} ${txUrl(chain, hash)}`);
  return { chain, hash, time, member: who };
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

async function startBlocks(slots: readonly DestKey[]): Promise<Record<ChainKey, bigint>> {
  const blocks = { lasna: await pub("lasna").getBlockNumber() } as Record<ChainKey, bigint>;
  for (const chain of slots) blocks[chain] = await pub(chain).getBlockNumber();
  return blocks;
}

function report(step: LoopStep): void {
  const t = timings(step);
  if (step.lasna) console.log(`  Lasna  react      ${txUrl("lasna", step.lasna.hash)}  (+${t.toLasna} s)`);
  step.callbacks.forEach((c, i) => console.log(`  ${c.chain.padEnd(6)} callback   ${txUrl(c.chain, c.hash)}  (+${t.toCallbacks[i]} s) ${c.note ?? ""}`));
  if (step.lasna) marker("TX", "lasna", step.lasna.hash);
  step.callbacks.forEach((c) => marker("TX", `callback-${c.chain}`, c.hash));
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
  banner("Members join on their home chains; the roster fills on Lasna");
  marker("STEP", "joins");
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
  marker("STEP", "activated");
  return step;
}

async function roundPhase(id: bigint, slots: readonly DestKey[], members: readonly MemberName[], round: bigint,
  skip?: { member: MemberName; round: bigint }): Promise<LoopStep> {
  banner(`Round ${round}: ${skip?.round === round ? `${cap(skip.member)} does not pay` : "everyone pays"}`);
  marker("STEP", `round${round}`);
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
  if (missed) marker("STEP", `round${round}-wait`);
  await waitFor(missed ? "the CRON clock to close the round after deadline + grace" : "settleRound() on every vault", timeout,
    async () => {
      for (const chain of slots) if ((await stateOf(chain, vaultOf(d, chain, id))).round <= round) return false;
      return true;
    });

  return collectRound(id, slots, round, origins, from, missed ? { members: [skip!.member], deadline } : undefined);
}

/** Builds a settled round's record: Lasna decision, per-origin Lasna reactions, and the callbacks on each chain. */
async function collectRound(id: bigint, slots: readonly DestKey[], round: bigint, origins: TxRef[],
  from: Record<ChainKey, bigint>, missed?: { members: MemberName[]; deadline: bigint }): Promise<LoopStep> {
  const who = missed && missed.members.length === CIRCLES.main.members.length ? "every member" : missed?.members.join(", ");
  const step: LoopStep = {
    label: missed ? `Round ${round}: deadline, ${who} defaulted` : `Round ${round}: last payment -> pot paid`,
    origins, callbacks: [], dueAt: missed ? Number(missed.deadline + GRACE_SECONDS) : undefined,
  };
  step.lasna = await findEvent("lasna", reactive, "RoundSettled", { circleId: id, round }, from.lasna,
    (a) => `${["ALL_PAID", "DEADLINE"][Number(a.reason)]}`);
  step.reactions = await lasnaReactions(origins, "ContributionCounted", (member) => ({ circleId: id, round, member }),
    from.lasna);
  for (const chain of slots) {
    const vault = vaultOf(d, chain, id);
    const cb = await findEvent(chain, vault, "PotPaid", { circleId: id, round }, from[chain],
      (a) => `(${Number(a.amount as bigint) / 1e6} mUSDC to ${String(a.recipient).slice(0, 8)}…)`);
    const covered = missed && missed.members.some((m) => HOME[m] === chain) ? await findEvent(chain, vault, "DefaultCovered", { circleId: id, round }, from[chain],
      (a) => `incl. ${Number(a.amount as bigint) / 1e6} mUSDC per defaulter from collateral`) : undefined;
    if (cb && covered) cb.note = `${cb.note} ${covered.note}`;
    if (cb) step.callbacks.push(cb);
  }
  report(step);
  marker("STEP", `round${round}-settled`);
  return step;
}

/** Mint and approve so `who` can join a gate vault (an unregistered circle sharing a reputation contract). */
async function prepareGate(plan: CirclePlan, who: MemberName[]): Promise<void> {
  const vault = vaultOf(d, "base", CIRCLES[plan].id);
  const token = requireAddress(d.base.MockUSDC, "MockUSDC on base");
  const need = collateralFor(CIRCLES[plan].members.length);
  for (const m of who) {
    const address = account(m).address;
    const balance = (await pub("base").readContract({ address: token, abi: abi.token, functionName: "balanceOf", args: [address] })) as bigint;
    if (balance < need) await act("base", m, token, "faucet");
    const allowance = (await pub("base").readContract({ address: token, abi: abi.token, functionName: "allowance", args: [address, vault] })) as bigint;
    if (allowance < need) await act("base", m, token, "approve", [vault, 2n ** 256n - 1n]);
  }
}

/** `who` tries to join a gate vault on Base. The tx is sent even if it will revert, so the outcome is on-chain. */
async function gateJoin(plan: CirclePlan, who: MemberName): Promise<LoopStep> {
  const { id, reputation } = CIRCLES[plan];
  const vault = vaultOf(d, "base", id);
  const record = (await pub("base").readContract({ address: reputationOf(d, "base", reputation), abi: abi.reputation,
    functionName: "defaults", args: [account(who).address] })) as bigint;
  console.log(`  ${cap(who)} has ${record} default(s) on Base's reputation contract`);

  const w = wallet("base", who);
  const hash: Hex = await w.writeContract({ address: vault, abi: abi.circle, functionName: "join", gas: GATE_JOIN_GAS,
    chain: w.chain, account: w.account });
  const receipt = await pub("base").waitForTransactionReceipt({ hash });
  const time = await blockTime("base", receipt.blockNumber);
  const outcome = receipt.status === "success" ? "accepted" : `rejected, HasDefaults(${record})`;
  console.log(`  ${who.padEnd(5)} join       ${txUrl("base", hash)}  ${outcome}`);
  marker("TX", `gate-${who}-${receipt.status === "success" ? "accepted" : "rejected"}`, hash);
  return {
    label: `${cap(who)} joins circle ${id} on Base: ${outcome}`,
    origins: [{ chain: "base", hash, time, member: who, note: `(${outcome})` }],
    callbacks: [],
  };
}

async function reputationDemo(): Promise<void> {
  await prepareGate("reputation", ["dayo"]);
  const step = await gateJoin("reputation", "dayo");
  saveRun({ plan: "reputation", circleId: CIRCLES.reputation.id.toString(), startedAt: new Date().toISOString(), steps: [step] });
  writeReports();
}

/** One-off setup before recording: gas checks, mint and approve for the circle and its gate vault. */
async function prepare(plan: "clean"): Promise<void> {
  useWalletSet(CIRCLES[plan].walletSet);
  const { id, slots, members } = CIRCLES[plan];
  await checkHealth(id, slots);
  await prepareMembers(id, members);
  await prepareGate("cleanGate", ["dayo", "efe"]);
  console.log("\nReady. Every wallet has gas, mUSDC and approvals.");
}

/** Machine-readable progress line for scripts/src/record.ts; printed only when DEMO_MARKERS is set. */
function marker(...parts: string[]): void {
  if (process.env.DEMO_MARKERS) console.log(`@@${parts.join(" ")}`);
}

function banner(text: string): void {
  console.log(`\n=== ${text} ===`);
}

function cap(name: string): string {
  return name[0].toUpperCase() + name.slice(1);
}

async function status(plan: CirclePlan): Promise<void> {
  const { id, slots } = CIRCLES[plan];
  for (const chain of slots) {
    const s = await stateOf(chain, vaultOf(d, chain, id));
    console.log(`${chain}: phase ${s.phase}, round ${s.round}, deadline ${s.deadline}`);
  }
  if (CIRCLES[plan].registered) await checkHealth(id, slots).then(() => console.log("health: ok"));
}

/** Rebuilds the record of a round that settled while the runner was not recording it (e.g. after an RPC error). */
async function recoverRound(plan: CirclePlan, round: bigint, defaulters: MemberName[], hashes: Hex[]): Promise<void> {
  const { id, slots, roundDuration } = CIRCLES[plan];
  useWalletSet(CIRCLES[plan].walletSet);
  const run = latestRun(plan);
  const prevLabel = round === 0n ? "Roster" : `Round ${round - 1n}:`;
  const prevIndex = run?.steps.findIndex((s) => s.label.startsWith(prevLabel)) ?? -1;
  const prev = run?.steps[prevIndex];
  if (!run || !prev?.lasna) throw new Error(`No recorded step before round ${round} in the latest ${plan} run`);

  const memberOf = new Map(CIRCLES[plan].members.map((m) => [account(m).address.toLowerCase(), m]));
  const origins: TxRef[] = [];
  for (const hash of hashes) {
    const chain = await chainOfTx(slots, hash);
    const tx = await pub(chain).getTransaction({ hash });
    const receipt = await pub(chain).getTransactionReceipt({ hash });
    origins.push({ chain, hash, time: await blockTime(chain, receipt.blockNumber), member: memberOf.get(tx.from.toLowerCase()) });
  }

  const from = { lasna: await blockOf("lasna", prev.lasna.hash) } as Record<ChainKey, bigint>;
  for (const cb of prev.callbacks) from[cb.chain] = await blockOf(cb.chain, cb.hash);
  // On Lasna the next deadline is the settling block's timestamp + roundDuration.
  const missed = defaulters.length ? { members: defaulters, deadline: BigInt(prev.lasna.time) + roundDuration } : undefined;

  const step = await collectRound(id, slots, round, origins, from, missed);
  run.steps.splice(prevIndex + 1, 0, step);
  saveRun(run);
  writeReports();
}

async function chainOfTx(slots: readonly DestKey[], hash: Hex): Promise<DestKey> {
  for (const chain of slots) {
    try {
      await pub(chain).getTransactionReceipt({ hash });
      return chain;
    } catch {
      // not on this chain
    }
  }
  throw new Error(`${hash} not found on ${slots.join(" or ")}`);
}

// ------------------------------------------------------------------- main

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  if (command === "reputation") return reputationDemo();
  if (command === "prepare") return prepare(rest[0] as "clean");
  if (command === "status") return status(rest[0] as CirclePlan);
  if (command === "recover-round") {
    const [plan, round, ...more] = rest;
    const skipAt = more.indexOf("--skip");
    const defaulters = skipAt >= 0 ? (more[skipAt + 1].split(",") as MemberName[]) : [];
    const hashes = more.filter((h, i) => h.startsWith("0x") && i !== skipAt + 1) as Hex[];
    return recoverRound(plan as CirclePlan, BigInt(round), defaulters, hashes);
  }
  if (command !== "proof" && command !== "main" && command !== "clean") {
    throw new Error("Usage: npm run demo -- <proof|main|clean|prepare|reputation|status|recover-round>");
  }

  const { id, slots, members, walletSet, roundDuration } = CIRCLES[command];
  useWalletSet(walletSet);
  const skipArg = rest[rest.indexOf("--skip") + 1];
  const skip = rest.includes("--skip")
    ? { member: skipArg.split(":")[0] as MemberName, round: BigInt(skipArg.split(":")[1]) }
    : undefined;

  const active = (await stateOf(slots[0], vaultOf(d, slots[0], id))).phase >= PHASE_ACTIVE;
  // A circle already under way continues its latest run, so one circle is one record.
  const run: Run = (active && latestRun(command)) ||
    { plan: command, circleId: id.toString(), startedAt: new Date().toISOString(), steps: [] };
  const persist = () => {
    saveRun(run);
    writeReports();
  };

  console.log(`Circle ${id}: ${members.length} members on ${slots.join(" + ")}, ${Number(CONTRIBUTION) / 1e6} mUSDC per round, ` +
    `${Number(collateralFor(members.length)) / 1e6} mUSDC collateral, ${roundDuration} s rounds + ${GRACE_SECONDS} s grace`);
  console.log(`Collector: AjoReactive on Lasna ${addressUrl("lasna", reactive)}`);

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
    if (command === "clean") {
      banner(`Reputation: circle ${CIRCLES.cleanGate.id} on Base shares this circle's reputation contract`);
      marker("STEP", "gate");
      await prepareGate("cleanGate", ["dayo", "efe"]);
      run.steps.push(await gateJoin("cleanGate", "dayo"));
      run.steps.push(await gateJoin("cleanGate", "efe"));
      persist();
    }
    marker("STEP", "done");
    console.log("\nDone. Loop hashes in docs/LOOP_TXS.md, timings in docs/LATENCY.md");
  } finally {
    if (run.steps.length) persist();
  }
}

main().catch((err) => {
  console.error(`\nDemo stopped: ${(err as Error).message}`);
  process.exitCode = 1;
});

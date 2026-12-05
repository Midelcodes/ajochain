import { useQuery } from "@tanstack/react-query";
import type { Address } from "viem";
import { circleAbi, reactiveAbi, reputationAbi } from "../abis";
import { client, destKeyOf, type DestKey } from "../lib/chains";
import { REACTIVE, type CircleCfg } from "../lib/circles";

export const POLL_MS = 4_000;

/** Phases as numbered in IAjoReactive (Lasna) and AjoCircle (vaults). */
export const LASNA_PHASE = ["None", "Joining", "Active", "Completed"] as const;
export const VAULT_PHASE = ["Joining", "Active", "Completed"] as const;

export interface VaultState {
  chain: DestKey;
  address: Address;
  phase: (typeof VAULT_PHASE)[number];
  round: number;
  deadline: number;
  joined: number;
  /** This chain's pot for the round shown in the hero. */
  pot: bigint;
  contribution: bigint;
  collateral: bigint;
  /** member => collateral still locked here */
  collateralOf: Record<string, bigint>;
}

export interface MemberState {
  address: Address;
  home?: DestKey;
  /** 0-based payout position: receives the pot in round `turn`. */
  turn: number;
  paid: boolean;
  collateral: bigint;
  /** chain => defaults recorded in the reputation contract this circle's vault on that chain uses */
  defaults: Partial<Record<DestKey, number>>;
}

export interface CircleState {
  id: number;
  phase: (typeof LASNA_PHASE)[number];
  /** 0-based round Lasna is counting (== totalRounds once completed). */
  round: number;
  totalRounds: number;
  totalMembers: number;
  roundDuration: number;
  grace: number;
  deadline: number;
  paidCount: number;
  clockRunning: boolean;
  members: MemberState[];
  vaults: VaultState[];
  /** Round whose pots are shown: the current one, or the last one once completed. */
  potRound: number;
  contribution: bigint;
  collateral: bigint;
}

async function readCircle(cfg: CircleCfg): Promise<CircleState> {
  const lasna = client("lasna");
  const id = BigInt(cfg.id);
  const [c, clockRunning] = await Promise.all([
    lasna.readContract({ address: REACTIVE.address, abi: reactiveAbi, functionName: "getCircle", args: [id] }),
    lasna.readContract({ address: REACTIVE.address, abi: reactiveAbi, functionName: "clockRunning" }),
  ]);
  const order = [...c.order];
  const round = Number(c.round);
  const totalRounds = Number(c.totalRounds);
  const potRound = Math.min(round, totalRounds - 1);

  // Lasna has no Multicall3, so these are individual calls (one per member).
  const paid = await Promise.all(
    order.map((m) =>
      lasna.readContract({ address: REACTIVE.address, abi: reactiveAbi, functionName: "hasPaid", args: [id, c.round, m] }),
    ),
  );

  const vaults = await Promise.all(
    cfg.vaults.map(async (v): Promise<VaultState> => {
      const contract = { address: v.address, abi: circleAbi } as const;
      const contracts = [
        { ...contract, functionName: "getState" },
        { ...contract, functionName: "potOf", args: [BigInt(potRound)] },
        { ...contract, functionName: "contribution" },
        { ...contract, functionName: "collateral" },
        ...order.map((m) => ({ ...contract, functionName: "collateralOf", args: [m] })),
      ];
      // Mixed function names in one batch: viem cannot type this tuple, so the result shape is asserted below.
      const [state, pot, contribution, collateral, ...held] = (await client(v.chain).multicall({
        allowFailure: false,
        contracts: contracts as never,
      })) as unknown as [readonly [number, bigint, bigint, bigint, bigint], bigint, bigint, bigint, ...bigint[]];
      return {
        chain: v.chain,
        address: v.address,
        phase: VAULT_PHASE[state[0]],
        round: Number(state[1]),
        deadline: Number(state[2]),
        joined: Number(state[3]),
        pot,
        contribution,
        collateral,
        collateralOf: Object.fromEntries(order.map((m, i) => [m.toLowerCase(), held[i]])),
      };
    }),
  );

  // Every member's record on each vault's reputation contract: a default flags the member on both chains.
  const defaults: Partial<Record<DestKey, number[]>> = {};
  await Promise.all(
    cfg.vaults.map(async ({ chain, reputation }) => {
      if (order.length === 0) return;
      const counts = await client(chain).multicall({
        allowFailure: false,
        contracts: order.map((m) => ({ address: reputation, abi: reputationAbi, functionName: "defaults", args: [m] }) as const),
      });
      defaults[chain] = (counts as bigint[]).map(Number);
    }),
  );

  const members = order.map((address, i): MemberState => {
    const home = destKeyOf(c.homeChainIds[i]);
    const vault = vaults.find((v) => v.chain === home);
    return {
      address,
      home,
      turn: i,
      paid: paid[i],
      collateral: vault?.collateralOf[address.toLowerCase()] ?? 0n,
      defaults: Object.fromEntries(Object.entries(defaults).map(([chain, list]) => [chain, list![i]])),
    };
  });

  return {
    id: cfg.id,
    phase: LASNA_PHASE[c.phase],
    round,
    totalRounds,
    totalMembers: Number(c.totalMembers),
    roundDuration: Number(c.roundDuration),
    grace: Number(c.graceSeconds),
    deadline: Number(c.deadline),
    paidCount: Number(c.paidCount),
    clockRunning,
    members,
    vaults,
    potRound,
    contribution: vaults[0]?.contribution ?? 0n,
    collateral: vaults[0]?.collateral ?? 0n,
  };
}

export function useCircle(cfg: CircleCfg) {
  return useQuery({
    queryKey: ["circle", cfg.id],
    queryFn: () => readCircle(cfg),
    refetchInterval: POLL_MS,
    placeholderData: (previous) => (previous?.id === cfg.id ? previous : undefined),
  });
}

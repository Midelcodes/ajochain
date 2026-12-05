import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { Hex } from "viem";
import { useAccount, useReadContracts, useSwitchChain, useWriteContract } from "wagmi";
import { circleAbi, reputationAbi, tokenAbi } from "../abis";
import { POLL_MS, type CircleState } from "../hooks/useCircle";
import { CHAINS, client, txUrl, type DestKey } from "../lib/chains";
import type { CircleCfg } from "../lib/circles";
import { knownHome, usdc } from "../lib/format";
import { WalletButton } from "./Header";
import { Card, ChainBadge, ExtLink, Section, useNow } from "./ui";

type Status = { kind: "idle" | "wallet" | "sent" | "done" | "failed"; what?: string; hash?: Hex; error?: string };

function Step({ n, title, body, children }: { n: number; title: string; body: React.ReactNode; children: React.ReactNode }) {
  return (
    <li className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex gap-3">
        <span className="grid size-7 shrink-0 place-items-center rounded-full bg-accent-soft text-sm font-semibold text-accent">{n}</span>
        <div>
          <p className="font-medium">{title}</p>
          <p className="text-sm text-muted">{body}</p>
        </div>
      </div>
      <div className="shrink-0 sm:pl-4">{children}</div>
    </li>
  );
}

export function Actions({ cfg, c }: { cfg: CircleCfg; c?: CircleState }) {
  const { address, chainId, isConnected } = useAccount();
  const { switchChain, isPending: switching } = useSwitchChain();
  const { writeContractAsync } = useWriteContract();
  const queryClient = useQueryClient();
  const now = useNow();
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const vaultChains = cfg.vaults.map((v) => v.chain);
  const [picked, setPicked] = useState<DestKey>(vaultChains[0]);

  const member = c?.members.find((m) => m.address.toLowerCase() === address?.toLowerCase());
  const suggested = address ? (knownHome(address) as DestKey | undefined) : undefined;
  const home: DestKey = member?.home ?? (suggested && vaultChains.includes(suggested) ? suggested : picked);
  const homeLocked = Boolean(member?.home);
  const vault = cfg.vaults.find((v) => v.chain === home)!;
  const vaultState = c?.vaults.find((v) => v.chain === home);
  const { token, reputation } = vault;
  const homeId = CHAINS[home].chain.id as 84532 | 1301;
  const round = BigInt(vaultState?.round ?? 0);

  const reads = useReadContracts({
    allowFailure: false,
    contracts: address && token && reputation
      ? [
          { chainId: homeId, address: token, abi: tokenAbi, functionName: "balanceOf", args: [address] },
          { chainId: homeId, address: token, abi: tokenAbi, functionName: "allowance", args: [address, vault.address] },
          { chainId: homeId, address: vault.address, abi: circleAbi, functionName: "hasJoined", args: [address] },
          { chainId: homeId, address: vault.address, abi: circleAbi, functionName: "isLocalMember", args: [address] },
          { chainId: homeId, address: vault.address, abi: circleAbi, functionName: "hasContributed", args: [round, address] },
          { chainId: homeId, address: reputation, abi: reputationAbi, functionName: "defaults", args: [address] },
        ]
      : [],
    query: { enabled: Boolean(address && token && reputation), refetchInterval: POLL_MS },
  });
  const [balance, allowance, joined, isLocal, contributed, defaults] = (reads.data ?? []) as unknown as
    [bigint?, bigint?, boolean?, boolean?, boolean?, bigint?];

  const collateral = c?.collateral ?? 0n;
  const contribution = c?.contribution ?? 0n;
  const approveAmount = collateral + contribution * BigInt(c?.totalRounds ?? 0);
  const busy = status.kind === "wallet" || status.kind === "sent";

  async function run(what: string, send: () => Promise<Hex>) {
    try {
      setStatus({ kind: "wallet", what });
      const hash = await send();
      setStatus({ kind: "sent", what, hash });
      const receipt = await client(home).waitForTransactionReceipt({ hash });
      setStatus({ kind: receipt.status === "success" ? "done" : "failed", what, hash });
      reads.refetch();
      queryClient.invalidateQueries({ queryKey: ["circle", cfg.id] });
    } catch (err) {
      const e = err as { shortMessage?: string; message: string };
      setStatus({ kind: "failed", what, error: (e.shortMessage ?? e.message).split("\n")[0] });
    }
  }

  /** A step's button: switches network first when the wallet is not on the home chain. */
  function ActionButton({ label, blocked, onClick }: { label: string; blocked?: string; onClick: () => void }) {
    if (!isConnected) return <button type="button" disabled className="btn-disabled">Connect first</button>;
    if (chainId !== homeId) {
      return (
        <button type="button" disabled={switching} onClick={() => switchChain({ chainId: homeId })} className="btn-secondary">
          Switch to {CHAINS[home].short}
        </button>
      );
    }
    return (
      <div className="flex flex-col items-start gap-1 sm:items-end">
        <button type="button" disabled={Boolean(blocked) || busy} onClick={onClick} className="btn-primary">{label}</button>
        {blocked && <span className="max-w-56 text-xs text-muted sm:text-right">{blocked}</span>}
      </div>
    );
  }

  const joinBlocked = !c || !vaultState ? "Loading circle…"
    : vaultState.phase !== "Joining" ? "This circle is no longer taking members"
    : joined ? "You have already joined"
    : (defaults ?? 0n) > 0n ? `Refused: ${defaults} default(s) recorded on ${CHAINS[home].short}`
    : vaultState.joined >= c.totalMembers ? "This vault is full"
    : (balance ?? 0n) < collateral ? `Needs ${usdc(collateral)} mUSDC: get test mUSDC first`
    : (allowance ?? 0n) < collateral ? "Approve first"
    : undefined;

  const contributeBlocked = !c || !vaultState ? "Loading circle…"
    : vaultState.phase !== "Active" ? (vaultState.phase === "Joining" ? "Opens when the roster is full" : "The circle is complete")
    : !isLocal ? `Not a member with ${CHAINS[home].short} as home`
    : contributed ? `Paid for round ${vaultState.round + 1}`
    : now > vaultState.deadline ? "Round deadline has passed"
    : (balance ?? 0n) < contribution ? "Not enough mUSDC"
    : (allowance ?? 0n) < contribution ? "Approve first"
    : undefined;

  return (
    <Section
      id="actions"
      eyebrow="Take part"
      title="Join or pay with your wallet"
      intro="Testnet only. Each step runs on your home chain: the vault there holds your collateral and payments, and the collector on Lasna does the rest."
    >
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line p-5">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-muted">Home chain</span>
            {homeLocked || vaultChains.length === 1 ? (
              <ChainBadge chain={home} long />
            ) : (
              <div className="inline-flex rounded-full border border-line p-0.5" role="radiogroup" aria-label="Home chain">
                {vaultChains.map((chain) => (
                  <button key={chain} type="button" role="radio" aria-checked={home === chain} onClick={() => setPicked(chain)}
                    className={`rounded-full px-3 py-1 text-sm ${home === chain ? "bg-accent text-surface" : "text-muted hover:text-ink"}`}>
                    {CHAINS[chain].name}
                  </button>
                ))}
              </div>
            )}
            {homeLocked && <span className="text-muted">(set when you joined)</span>}
          </div>
          {isConnected ? (
            <div className="tnum text-sm text-muted">
              Balance <span className="font-medium text-ink">{balance !== undefined ? usdc(balance) : "…"} mUSDC</span>
              <span className="mx-2">·</span>
              Approved <span className="font-medium text-ink">{allowance !== undefined ? usdc(allowance) : "…"}</span>
            </div>
          ) : (
            <WalletButton />
          )}
        </div>
        <ol className="divide-y divide-line">
          <Step n={1} title="Get test mUSDC" body="The MockUSDC faucet mints 1,000 mUSDC to you on this chain.">
            <ActionButton label="Get 1,000 mUSDC" blocked={token ? undefined : "No token on this chain"}
              onClick={() => run("Faucet", () => writeContractAsync({ chainId: homeId, address: token!, abi: tokenAbi, functionName: "faucet" }))} />
          </Step>
          <Step n={2} title="Approve the vault" body={`Covers ${usdc(collateral)} collateral plus ${c?.totalRounds ?? "…"} rounds of ${usdc(contribution)}.`}>
            <ActionButton label={`Approve ${usdc(approveAmount)}`}
              blocked={!c ? "Loading circle…" : (allowance ?? 0n) >= approveAmount ? "Already approved" : undefined}
              onClick={() => run("Approve", () => writeContractAsync({ chainId: homeId, address: token!, abi: tokenAbi, functionName: "approve", args: [vault.address, approveAmount] }))} />
          </Step>
          <Step n={3} title="Join the circle" body={`Locks ${usdc(collateral)} mUSDC. Your turn is the order your join reaches the collector.`}>
            <ActionButton label="Join" blocked={joinBlocked}
              onClick={() => run("Join", () => writeContractAsync({ chainId: homeId, address: vault.address, abi: circleAbi, functionName: "join" }))} />
          </Step>
          <Step n={4} title="Pay this round" body={`${usdc(contribution)} mUSDC before the deadline. If you are last, the pot is paid within seconds.`}>
            <ActionButton label="Contribute" blocked={contributeBlocked}
              onClick={() => run("Contribute", () => writeContractAsync({ chainId: homeId, address: vault.address, abi: circleAbi, functionName: "contribute" }))} />
          </Step>
        </ol>
        {status.kind !== "idle" && (
          <p className={`border-t border-line px-5 py-3 text-sm ${status.kind === "failed" ? "text-bad" : status.kind === "done" ? "text-ok" : "text-muted"}`} role="status">
            {status.kind === "wallet" && `${status.what}: confirm in your wallet…`}
            {status.kind === "sent" && `${status.what}: sent, waiting for ${CHAINS[home].short}…`}
            {status.kind === "done" && `${status.what}: confirmed.`}
            {status.kind === "failed" && `${status.what} failed${status.error ? `: ${status.error}` : "."}`}
            {status.hash && <> <ExtLink href={txUrl(home, status.hash)}>View transaction</ExtLink></>}
          </p>
        )}
      </Card>
    </Section>
  );
}

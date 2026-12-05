import type { Address } from "viem";
import { generated } from "../config";
import { CALLBACK_PROXY, DEST_KEYS, addressUrl, type ChainKey, type DestKey } from "../lib/chains";
import { CIRCLES, PLAN_LABEL, REACTIVE, type VaultCfg } from "../lib/circles";
import { Card, ChainBadge, ExtLink, Section } from "./ui";

interface Row {
  chain: ChainKey;
  name: string;
  role: string;
  address: Address;
}

/** Circles (newest first) using each address on a chain, e.g. "circles 3, 4". */
function usedBy(chain: DestKey, pick: (v: VaultCfg) => Address): Map<string, number[]> {
  const map = new Map<string, number[]>();
  for (const circle of CIRCLES) {
    const vault = circle.vaults.find((v) => v.chain === chain);
    if (!vault) continue;
    const key = pick(vault);
    map.set(key, [...(map.get(key) ?? []), circle.id]);
  }
  return map;
}

const circlesText = (ids: number[]) => `${ids.length > 1 ? "circles" : "circle"} ${ids.join(", ")}`;

function rows(): Row[] {
  const list: Row[] = [
    { chain: "lasna", name: "AjoReactive", role: "The collector: roster, tally, clock and every payout decision", address: REACTIVE.address },
  ];
  for (const chain of DEST_KEYS) {
    const vaults = CIRCLES.flatMap((circle) => {
      const vault = circle.vaults.find((v) => v.chain === chain);
      return vault ? [{ circle, vault }] : [];
    });
    if (vaults.length === 0) continue;
    for (const { circle, vault } of vaults) {
      const label = PLAN_LABEL[circle.plan] ?? circle.plan;
      const role = circle.registered
        ? `${label}: ${circle.size} members`
        : `${label}: vault only, not registered on Lasna`;
      list.push({ chain, name: `AjoCircle ${circle.id}`, role, address: vault.address });
    }
    for (const [address, ids] of usedBy(chain, (v) => v.reputation)) {
      list.push({ chain, name: "AjoReputation", role: `Shared default record, used by ${circlesText(ids)}`, address: address as Address });
    }
    for (const [address, ids] of usedBy(chain, (v) => v.token)) {
      list.push({ chain, name: "MockUSDC", role: `Test token (6 decimals, open faucet) for ${circlesText(ids)}`, address: address as Address });
    }
    list.push({ chain, name: "Callback proxy", role: "Reactive Network's delivery contract (not ours)", address: CALLBACK_PROXY[chain] });
  }
  return list;
}

const doc = (file: string) => `${generated.repo}/blob/main/docs/${file}`;

export function Verify() {
  return (
    <Section
      id="verify"
      eyebrow="Verify it yourself"
      title="Every contract, every transaction"
      intro="Nothing on this page comes from a server. Check the contracts on each chain's explorer, or read the recorded loops in the repo."
    >
      <Card className="overflow-hidden">
        <ul className="divide-y divide-line">
          {rows().map((r) => (
            <li key={`${r.chain}-${r.name}-${r.address}`} className="grid gap-1 px-4 py-3 sm:grid-cols-[7rem_10rem_1fr_auto] sm:items-center sm:gap-4 sm:px-5">
              <span><ChainBadge chain={r.chain} /></span>
              <span className="font-medium">{r.name}</span>
              <span className="text-sm text-muted">{r.role}</span>
              <ExtLink href={addressUrl(r.chain, r.address)} className="font-mono text-xs break-all">{r.address}</ExtLink>
            </li>
          ))}
        </ul>
      </Card>
      <div className="mt-5 grid gap-3 sm:grid-cols-3">
        {[
          { file: "LOOP_TXS.md", title: "Loop transactions", body: "Origin tx → Lasna reactive tx → callback, for every step of a recorded run." },
          { file: "LATENCY.md", title: "Latency", body: "Seconds from the last payment to the Lasna decision and to each pot payout." },
          { file: "ADDRESSES.md", title: "Addresses", body: "Every deployed contract and the setup transactions." },
        ].map((d) => (
          <a key={d.file} href={doc(d.file)} target="_blank" rel="noreferrer" className="rounded-2xl border border-line bg-surface p-4 hover:border-accent">
            <p className="font-medium">{d.title} ↗</p>
            <p className="mt-1 text-sm text-muted">{d.body}</p>
            <p className="mt-2 font-mono text-xs text-accent">docs/{d.file}</p>
          </a>
        ))}
      </div>
    </Section>
  );
}

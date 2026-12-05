import type { CircleState, MemberState } from "../hooks/useCircle";
import { CHAINS, addressUrl, type DestKey } from "../lib/chains";
import { nameOf, short, usdc } from "../lib/format";
import { Card, ChainBadge, ExtLink, Section, Skeleton } from "./ui";

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2 py-1.5">
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="tnum text-right text-sm font-medium">{children}</dd>
    </div>
  );
}

function PaidMark({ m, c }: { m: MemberState; c: CircleState }) {
  if (c.phase !== "Active") return <span className="text-muted">-</span>;
  return m.paid ? (
    <span className="inline-flex items-center gap-1 text-ok">
      <svg viewBox="0 0 20 20" className="size-4" fill="currentColor" aria-hidden>
        <path d="M8.1 13.6 4.5 10l-1.4 1.4 5 5 9-9-1.4-1.4z" />
      </svg>
      Paid
    </span>
  ) : (
    <span className="text-muted">Not yet</span>
  );
}

function Defaults({ m }: { m: MemberState }) {
  const entries = Object.entries(m.defaults) as [DestKey, number][];
  if (entries.length === 0) return <span className="text-muted">-</span>;
  return (
    <span className="inline-flex flex-wrap justify-end gap-1.5">
      {entries.map(([chain, count]) => (
        <span key={chain} className={count > 0 ? "text-bad" : "text-muted"} title={`Defaults recorded on ${CHAINS[chain].name}`}>
          {CHAINS[chain].short} {count}
        </span>
      ))}
    </span>
  );
}

function MemberCard({ m, c }: { m: MemberState; c: CircleState }) {
  const receiving = c.phase === "Active" && m.turn === c.round;
  const received = m.turn < c.round || c.phase === "Completed";
  const flagged = Object.values(m.defaults).some((n) => (n ?? 0) > 0);
  return (
    <Card className={`relative p-5 ${receiving ? "border-ochre ring-2 ring-ochre/30" : ""}`}>
      {receiving && (
        <span className="absolute -top-3 left-4 rounded-full bg-ochre px-2.5 py-0.5 text-xs font-semibold text-surface">
          Receives this round
        </span>
      )}
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="font-display text-xl font-semibold">{nameOf(m.address)}</p>
          {m.home ? (
            <ExtLink href={addressUrl(m.home, m.address)} className="font-mono text-xs text-muted">{short(m.address)}</ExtLink>
          ) : (
            <span className="font-mono text-xs text-muted">{short(m.address)}</span>
          )}
        </div>
        {m.home && <ChainBadge chain={m.home} />}
      </div>
      <dl className="mt-4 divide-y divide-line border-t border-line">
        <Row label="Payout turn">
          {m.turn + 1} <span className="font-normal text-muted">· round {m.turn + 1}</span>
          {received && <span className="ml-1.5 text-ok">received</span>}
        </Row>
        <Row label="Collateral locked">{usdc(m.collateral)} mUSDC</Row>
        <Row label="Paid this round"><PaidMark m={m} c={c} /></Row>
        <Row label="Defaults"><Defaults m={m} /></Row>
      </dl>
      {flagged && (
        <p className="mt-3 rounded-lg bg-bad-soft px-3 py-2 text-xs text-bad">
          Flagged in the shared reputation: other circles on that chain will refuse this member.
        </p>
      )}
    </Card>
  );
}

export function Members({ c }: { c?: CircleState }) {
  const open = c ? c.totalMembers - c.members.length : 0;
  return (
    <Section
      id="members"
      eyebrow="Members"
      title="Who is in the circle"
      intro="Payout order is the order in which joins reached the collector on Lasna. Collateral covers a missed payment, so early recipients cannot walk away owing the circle."
    >
      <div className="grid gap-5 pt-2 sm:grid-cols-2 lg:grid-cols-4">
        {!c &&
          Array.from({ length: 4 }, (_, i) => (
            <Card key={i} className="p-5">
              <Skeleton className="h-6 w-20" />
              <Skeleton className="mt-2 block h-3 w-28" />
              <Skeleton className="mt-6 block h-24 w-full" />
            </Card>
          ))}
        {c?.members.map((m) => <MemberCard key={m.address} m={m} c={c} />)}
        {Array.from({ length: open }, (_, i) => (
          <div key={`open-${i}`} className="grid min-h-48 place-items-center rounded-2xl border-2 border-dashed border-line p-5 text-center text-sm text-muted">
            <div>
              <p className="font-display text-lg text-ink">Open seat</p>
              <p className="mt-1">Turn {c!.members.length + i + 1}. Join below to take it.</p>
            </div>
          </div>
        ))}
      </div>
    </Section>
  );
}

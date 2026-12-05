/**
 * Prints the native balance of every project wallet on every chain:
 * lREACT on Lasna, ETH on Base Sepolia and Unichain Sepolia.
 */
import { resolve } from "node:path";
import { config } from "dotenv";
import { createPublicClient, formatEther, http, type Address } from "viem";

config({ path: resolve(import.meta.dirname, "../../.env"), quiet: true });

const CHAINS = [
  { label: "Lasna (lREACT)", rpc: process.env.LASNA_RPC_URL },
  { label: "Base Sepolia (ETH)", rpc: process.env.BASE_SEPOLIA_RPC_URL },
  { label: "Unichain Sepolia (ETH)", rpc: process.env.UNICHAIN_SEPOLIA_RPC_URL },
];
const WALLETS = ["DEPLOYER", "ADA", "BOLA", "CHIDI", "DAYO"];

const clients = CHAINS.map((c) => createPublicClient({ transport: http(c.rpc, { timeout: 30_000 }) }));

const rows = await Promise.all(
  WALLETS.map(async (name) => {
    const address = process.env[`${name}_ADDRESS`] as Address;
    const balances = await Promise.all(
      clients.map((client) =>
        client.getBalance({ address }).then(
          (wei) => Number(formatEther(wei)).toFixed(4),
          () => "error",
        ),
      ),
    );
    return { name, address, balances };
  }),
);

const header = ["Wallet", "Address", ...CHAINS.map((c) => c.label)];
const table = [header, ...rows.map((r) => [r.name, r.address, ...r.balances])];
const widths = header.map((_, i) => Math.max(...table.map((row) => row[i].length)));
for (const [i, row] of table.entries()) {
  console.log(row.map((cell, j) => cell.padEnd(widths[j])).join("  "));
  if (i === 0) console.log(widths.map((w) => "-".repeat(w)).join("  "));
}

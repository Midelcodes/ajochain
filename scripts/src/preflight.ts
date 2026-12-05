/**
 * Pre-deploy checks against the live networks:
 * - each RPC answers with the expected chain id,
 * - the callback proxies (destinations) and the SYSTEM contract (Lasna) have code,
 * - the deployer's native balance on every chain.
 */
import { createPublicClient, formatEther, http, type Address } from "viem";
import { resolve } from "node:path";
import { config } from "dotenv";

config({ path: resolve(import.meta.dirname, "../../.env") });

const SYSTEM: Address = "0x8888888888888888888888888888888888888888";

const NETWORKS = [
  { name: "Reactive Lasna", rpc: process.env.LASNA_RPC_URL, chainId: 5318007, mustHaveCode: { SYSTEM } },
  {
    name: "Base Sepolia",
    rpc: process.env.BASE_SEPOLIA_RPC_URL,
    chainId: 84532,
    mustHaveCode: { "callback proxy": process.env.BASE_SEPOLIA_CALLBACK_PROXY as Address },
  },
  {
    name: "Unichain Sepolia",
    rpc: process.env.UNICHAIN_SEPOLIA_RPC_URL,
    chainId: 1301,
    mustHaveCode: { "callback proxy": process.env.UNICHAIN_SEPOLIA_CALLBACK_PROXY as Address },
  },
];

const deployer = process.env.DEPLOYER_ADDRESS as Address | undefined;
let failed = false;

for (const net of NETWORKS) {
  console.log(`\n${net.name}`);
  if (!net.rpc) {
    console.log("  FAIL  RPC url missing in .env");
    failed = true;
    continue;
  }
  const client = createPublicClient({ transport: http(net.rpc, { timeout: 30_000 }) });
  try {
    const chainId = await client.getChainId();
    const ok = chainId === net.chainId;
    failed ||= !ok;
    console.log(`  ${ok ? "ok  " : "FAIL"}  chain id ${chainId} (expected ${net.chainId})`);

    for (const [label, address] of Object.entries(net.mustHaveCode)) {
      const code = await client.getCode({ address });
      const bytes = code ? (code.length - 2) / 2 : 0;
      failed ||= bytes === 0;
      console.log(`  ${bytes > 0 ? "ok  " : "FAIL"}  ${label} ${address} has ${bytes} bytes of code`);
    }

    if (deployer) {
      const balance = await client.getBalance({ address: deployer });
      console.log(`  info  deployer balance ${formatEther(balance)}`);
    }
  } catch (err) {
    failed = true;
    console.log(`  FAIL  ${(err as Error).message.split("\n")[0]}`);
  }
}

process.exitCode = failed ? 1 : 0;

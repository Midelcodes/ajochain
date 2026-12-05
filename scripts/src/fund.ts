/**
 * Moves testnet funds from the deployer. Every command tops up to a target; it never sends more than needed.
 *
 *   npm run fund -- members [eth] [chain]      gas for each member on their home chain (default 0.002 ETH)
 *   npm run fund -- dayo-base [eth]            gas for Dayo on Base, for the circle 2 rejection demo
 *   npm run fund -- clean [eth]                gas for the fresh circle 3 wallets (+ Dayo and Efe on Base)
 *   npm run fund -- vault <chain> <id> <eth>   top up a vault's callback-fee float
 *   npm run fund -- reactive <lREACT>          top up AjoReactive on Lasna
 *   npm run fund -- lreact <eth>               buy lREACT: send Base Sepolia ETH to the Lasna faucet (1 ETH = 100)
 */
import { formatEther, parseEther, type Address } from "viem";
import { HOME, account, pub, txUrl, useWalletSet, wallet, type ChainKey, type DestKey, type MemberName } from "./lib/config.js";
import { loadDeployments, requireAddress, vaultOf } from "./lib/contracts.js";

const LREACT_FAUCET: Address = "0x2afaFD298b23b62760711756088F75B7409f5967";
const MAX_FAUCET_ETH = parseEther("5");

async function topUp(chain: ChainKey, to: Address, target: bigint, label: string): Promise<void> {
  const balance = await pub(chain).getBalance({ address: to });
  if (balance >= target) {
    console.log(`  ${label}: ${formatEther(balance)} on ${chain}, nothing to send`);
    return;
  }
  await transfer(chain, to, target - balance, label);
}

async function transfer(chain: ChainKey, to: Address, value: bigint, label: string): Promise<void> {
  const w = wallet(chain, "deployer");
  const hash = await w.sendTransaction({ to, value, chain: w.chain, account: w.account });
  const receipt = await pub(chain).waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`Transfer to ${label} failed: ${hash}`);
  console.log(`  ${label}: sent ${formatEther(value)} on ${chain}\n    ${txUrl(chain, hash)}`);
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  const d = loadDeployments();

  switch (command) {
    case "members": {
      const target = parseEther(args[0] ?? "0.002");
      const only = args[1] as DestKey | undefined;
      for (const [name, chain] of Object.entries(HOME) as [MemberName, DestKey][]) {
        if (!only || chain === only) await topUp(chain, account(name).address, target, name);
      }
      break;
    }
    case "clean": {
      useWalletSet("clean");
      const target = parseEther(args[0] ?? "0.002");
      for (const name of ["ada", "bola", "chidi", "dayo", "efe"] as MemberName[]) {
        await topUp(HOME[name], account(name).address, target, `${name} (clean)`);
      }
      await topUp("base", account("dayo").address, target / 2n, "dayo (clean, Base)");
      break;
    }
    case "dayo-base":
      await topUp("base", account("dayo").address, parseEther(args[0] ?? "0.001"), "dayo (Base)");
      break;
    case "vault": {
      const [chain, id, eth] = args as [DestKey, string, string];
      await topUp(chain, vaultOf(d, chain, BigInt(id)), parseEther(eth), `vault ${id} on ${chain}`);
      break;
    }
    case "reactive":
      await topUp("lasna", requireAddress(d.lasna.AjoReactive, "AjoReactive"), parseEther(args[0]), "AjoReactive");
      break;
    case "lreact": {
      const value = parseEther(args[0]);
      if (value > MAX_FAUCET_ETH) throw new Error("The faucet accepts at most 5 ETH per transaction");
      await transfer("base", LREACT_FAUCET, value, "lREACT faucet");
      break;
    }
    default:
      throw new Error("Usage: npm run fund -- <members|clean|dayo-base|vault|reactive|lreact> ...");
  }
}

main().catch((err) => {
  console.error(`\nFunding failed: ${(err as Error).message.split("\n")[0]}`);
  process.exitCode = 1;
});

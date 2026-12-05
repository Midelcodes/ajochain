# Gas report

Generated from the Foundry test suite (57 tests, 0 skipped) with solc 0.8.29, optimizer on (200 runs).

```
cd contracts
forge test --gas-report --isolate
```

`--isolate` runs every top-level call as its own transaction, so storage reads and writes are priced cold, as they are on a real chain.

## Callback headroom

The Reactive callbacks run with fixed gas limits set in `AjoReactive`. Measured in the end-to-end tests (4 members, 2 chains, `--isolate`):

| Callback | Gas limit | Max used (end-to-end) | Max used (any test) | Headroom |
|---|---:|---:|---:|---:|
| `AjoCircle.activate` | 1,000,000 | 314,880 | 334,576 | ~3x |
| `AjoCircle.settleRound` | 1,500,000 | 148,634 | 162,726 | ~9x |

- `activate` is the heavier callback: it stores the 4-member order and refunds joiners left out of it. The 334,576 figure comes from a test that refunds an extra joiner.
- The heaviest `settleRound` is a final round, which also refunds collateral to every local member.

## Per-function cost

### AjoCircle (Base Sepolia, Unichain Sepolia)
Deployment: 1,737,940 gas (8,644 bytes).

| Function | Min | Median | Max | Notes |
|---|---:|---:|---:|---|
| `join` | 28,604 | 123,111 | 157,311 | Min is a revert path. |
| `contribute` | 28,604 | 97,521 | 97,521 | |
| `activate` | 23,137 | 311,873 | 334,576 | Callback. Min is a repeated, ignored call. |
| `settleRound` | 23,407 | 99,855 | 162,726 | Callback. Min is a repeated, ignored round. |
| `coverDebt` | 31,297 | 31,297 | 31,297 | |
| `withdrawEth` | 21,615 | 23,251 | 30,301 | |

### AjoReactive (Reactive Lasna)
Deployment: 2,254,624 gas (10,326 bytes).

| Function | Min | Median | Max | Notes |
|---|---:|---:|---:|---|
| `react` | 24,661 | 133,725 | 1,053,069 | See the caveat below. |
| `registerCircle` | 23,000 | 417,449 | 417,449 | Four subscriptions for a 2-chain circle. |
| `resumeClock` | 21,311 | 48,023 | 72,609 | |
| `pauseClock` | 23,500 | 27,110 | 30,720 | |
| `coverDebt` | 21,333 | 23,008 | 24,683 | |
| `withdraw` | 21,422 | 25,027 | 28,633 | |

The high `react` maximum is mostly the test mock, not AjoReactive. `MockSystem` stores every requested callback, payload included, in contract storage so the tests can replay it. That makes a `react` that requests two callbacks look far more expensive than it will be on Lasna. The real cost of `react` will be read from Lasna transaction receipts during the live run and recorded in `LATENCY.md`.

### AjoReputation
Deployment: 212,936 gas.

| Function | Min | Median | Max |
|---|---:|---:|---:|
| `addWriter` | 21,822 | 45,136 | 45,136 |
| `flag` | 24,014 | 39,526 | 48,076 |

### MockUSDC
Deployment: 511,590 gas.

| Function | Min | Median | Max |
|---|---:|---:|---:|
| `faucet` | 33,575 | 50,675 | 67,775 |
| `approve` | 46,678 | 46,678 | 46,678 |

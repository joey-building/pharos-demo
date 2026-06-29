# TimeLockVault: Build & Document on Pharos

A minimal but complete dapp on the **Pharos Atlantic testnet**: a per-user, time-locked native-token (PHRS) vault, plus a TypeScript script that reads from it, writes to it, and (for the bonus) triggers an intentional revert and decodes the on-chain reason into a human-readable message.

> 🌏 **中文文档**：全部文档均有中文版，见 [docs-zh/](docs-zh/)（[README](docs-zh/README.md) · [setup-notes](docs-zh/setup-notes.md) · [migration-guide](docs-zh/migration-guide.md) · [dx-feedback](docs-zh/dx-feedback.md) · [ai-usage](docs-zh/ai-usage.md)）。

> **Live on Pharos Atlantic testnet (chainId 688689)**
> - **Contract `TimeLockVault`:** [`0x636bF678DBBE99B2F934d5B250cc79587132c13b`](https://atlantic.pharosscan.xyz/address/0x636bF678DBBE99B2F934d5B250cc79587132c13b)
> - **Deploy tx:** [`0xfbe14b8c363187aad9321b4557a838eba81ee9f36d3650a23447c8474359e882`](https://atlantic.pharosscan.xyz/tx/0xfbe14b8c363187aad9321b4557a838eba81ee9f36d3650a23447c8474359e882) (block 25239193)
> - **Example write (deposit) tx:** [`0xd8bd6f38d74d63cad8c05c94300dc195c1f1b9612b88ee34768c61f79443b073`](https://atlantic.pharosscan.xyz/tx/0xd8bd6f38d74d63cad8c05c94300dc195c1f1b9612b88ee34768c61f79443b073) (block 25239434)
> - **Source: verified** ✅ via `forge verify-contract` against the documented `api.socialscan.io` endpoint (renders verified on the explorer; the conventional `pharosscan.xyz/api` is bot-walled, see [dx-feedback.md](dx-feedback.md) #4).

---

## Repo layout

| Path | What |
|---|---|
| [src/TimeLockVault.sol](src/TimeLockVault.sol) | The contract |
| [test/TimeLockVault.t.sol](test/TimeLockVault.t.sol) | Foundry tests (10, all passing): happy paths, all four reverts, the multi-deposit extend-lock case, partial withdraw, and event emission |
| [script/Deploy.s.sol](script/Deploy.s.sol) | Forge deploy script |
| [scripts/interact.ts](scripts/interact.ts) | viem read/write/failing-write script |
| [setup-notes.md](setup-notes.md) | Pharos environment setup + friction |
| [migration-guide.md](migration-guide.md) | Arbitrum → Pharos guide (≤800 words) |
| [dx-feedback.md](dx-feedback.md) | Top developer-experience pain points (the single source of truth for friction, severity-tagged + fixes) |
| [ai-usage.md](ai-usage.md) | How AI was used on this task |
| [docs-zh/](docs-zh/) | 中文版全部文档 (Chinese versions of all docs) |

---

## What I built

`TimeLockVault` ([src/TimeLockVault.sol](src/TimeLockVault.sol)) is a vault for the native token:

- **`deposit()`** (payable): lock PHRS. The first deposit starts a fixed lock window (1 hour, set in the constructor); each later deposit adds to the balance and **extends the lock**. The new unlock time (`now + lockDuration`) re-locks your *entire* balance, earlier deposits included. The unlock can only move later, never earlier.
- **`withdraw(amount)`**: withdraw up to your locked balance, but only after the lock expires.
- **Reads:** `balanceOf(addr)`, `unlockTimeOf(addr)`, `timeLeft(addr)`, `lockDuration()`.
- **Custom errors:** `EarlyWithdrawal(unlockTime, nowTime)`, `InsufficientBalance(requested, available)`, `ZeroDeposit()`, `TransferFailed()`.

The interaction script ([scripts/interact.ts](scripts/interact.ts), viem) does exactly three things:

1. **READ** a view function (`timeLeft` / `balanceOf`).
2. **WRITE** a `deposit()` and wait for the receipt.
3. **FAILING WRITE (bonus):** attempt `withdraw()` while still locked, catch the revert, and decode the custom error (`EarlyWithdrawal` + its args) into a clean one-liner instead of a raw stack trace.

### Why this contract

I wanted the smallest contract that still exercises every part of the brief without feeling contrived:

- **Reads and writes are both natural:** a deposit changes state; balance/timeLeft are obvious reads.
- **The failing call is deterministic.** Because the contract locks funds for an hour, an immediate `withdraw()` after `deposit()` is *guaranteed* to revert with `EarlyWithdrawal` inside the demo window, with no flaky timing and no fabricated failure.
- **Custom errors give the revert decoding something real to parse.** A plain `require("locked")` string would be trivial to print. Custom errors *with arguments* (`unlockTime`, `nowTime`) force the script to actually ABI-decode the revert payload, which is the interesting part.
- **It mirrors the Pharos docs' own PiggyBank/SimpleVault example** (a time-locked vault), so it doubles as a faithful "real-world example", while being an independent implementation (per-user balances, richer errors) rather than a copy.

An ERC-20 was the obvious alternative, but its reverts are dull (allowance/balance strings) and Pharos already ships a StandardERC20 template, so it would teach less.

---

## Run it yourself

**Prerequisites:** [Foundry](https://book.getfoundry.sh/getting-started/installation) and Node ≥ 18.

```bash
# 1. Clone + install
git clone <this-repo> && cd pharos-demo
npm install

# 2. Configure secrets
cp .env.example .env
# edit .env: set PRIVATE_KEY to a funded testnet key
# (faucet: https://testnet.pharosnetwork.xyz, see setup-notes.md)

# 3. Build + test the contract (local, no funds needed)
forge test -vv

# 4. (Optional) deploy your own instance
source .env
forge create src/TimeLockVault.sol:TimeLockVault \
  --rpc-url "$PHAROS_RPC_URL" --private-key "$PRIVATE_KEY" \
  --legacy --broadcast \
  --constructor-args 3600
# put the printed address in .env as VAULT_ADDRESS (or use the one above)

# 5. Interact: read + write + decoded failing write
npm run interact
```

Expected output of step 5 (from a real run):

```
① READ
   lockDuration : 3600s
   my locked    : 0.0004 PHRS
   timeLeft     : 3476s

② WRITE: deposit 0.0002 PHRS
   tx sent  : 0xd8bd6f38d74d63cad8c05c94300dc195c1f1b9612b88ee34768c61f79443b073
   status   : success (block 25239434, gas 33610)

③ FAILING WRITE: withdraw() while still locked (expected to revert)
   ✅ caught & decoded on-chain revert:
      → EarlyWithdrawal: funds are still locked. Unlocks at unix 1782755207 (in 3595s); chain time is 1782751612.
```

> **Note:** the public Pharos RPC is intermittently flaky and dislikes bursts of parallel requests. The script uses generous retries and sequential reads; if a run still dies with `RPC Request failed`, just re-run it. See [dx-feedback.md](dx-feedback.md).

---

## Time spent / where I stopped / next steps

**Time:** about 3 hours, comfortably inside the 3 to 4 hour window.

**What's done:** the contract and its tests, a live deploy to Pharos Atlantic, the read / write / failing-write script with decoded reverts, and all five required docs. Source verification came in a short follow-up pass, which I explain just below.

**A note on verification.** The contract is verified on the explorer (`Pass - Verified`). The catch was that the conventional verifier endpoint (`pharosscan.xyz/api`) is bot-walled, and the working API is on a different host (`api.socialscan.io`). The full write-up, including a read-API quirk that still reports it as "not verified", lives in [dx-feedback.md](dx-feedback.md) #4. My original ~3 hour build stopped at the bot-walled endpoint, and I found the working URL and verified in a short pass afterwards (see [ai-usage.md](ai-usage.md)).

**Where I'd take this further:**
1. Add a `withdraw-after-unlock` happy-path branch to the script (gated on `timeLeft == 0`), so a single run can show the full lifecycle.
2. Contribute a chainId `688689` entry to [`ethereum-lists/chains`](https://github.com/ethereum-lists/chains), so viem/wagmi, wallets, and `forge`'s verifier URL all resolve without hand-wiring (see [dx-feedback.md](dx-feedback.md) #5). The `Chain 688689 not supported` wall I first hit on `forge script` was an old-Foundry issue and no longer happens on current Foundry.
3. Add a thin wallet-connected frontend (viem plus a connect / deposit / withdraw page, reusing this repo's ABI and revert decoder). The goal isn't UI polish. It's to surface the browser and wallet-layer DX that the CLI path never touches, which would feed new `dx-feedback.md` entries: adding chainId 688689 to a wallet, how the wallet shows fees given `eth_maxPriorityFeePerGas: 0x0`, and whether the public RPC sets CORS headers for a browser origin. That's deliberately out of scope for the timebox, but it's the next thing I'd explore.

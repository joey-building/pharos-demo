# setup-notes.md: Deploying a dapp on Pharos Atlantic testnet

Everything below is what I actually configured to get this repo deploying and interacting with Pharos, plus the Pharos-specific friction I hit. Generic Solidity/Foundry setup is assumed.

## 1. Network parameters

These are the values you need everywhere (wallet, scripts, `foundry.toml`):

| Param | Value |
|---|---|
| Network name | Pharos Atlantic testnet |
| RPC endpoint | `https://atlantic.dplabs-internal.com` |
| Chain ID | `688689` |
| Native token | `PHRS` (18 decimals) |
| Block explorer | `https://atlantic.pharosscan.xyz` |
| Explorer flavor | Blockscout-style (`/address/…`, `/tx/…`) |

Confirmed live from the CLI before doing anything else:

```bash
cast chain-id     --rpc-url https://atlantic.dplabs-internal.com   # 688689
cast block-number --rpc-url https://atlantic.dplabs-internal.com   # ~25,238,900 at time of build
cast gas-price    --rpc-url https://atlantic.dplabs-internal.com   # 10000000000 (10 gwei)
```

> **Friction: the RPC hostname is non-obvious.** `dplabs-internal.com` reads like a private/internal URL and isn't something you'd guess; it only appears inside the docs (and the Pharos Skill Engine's `assets/networks.json`). There's no "official-looking" `rpc.pharos.xyz`. Double-check you've copied it exactly.

## 2. Getting test PHRS (faucet)

I funded the deployer key myself through the faucet. It's reached through the **Pharos testnet web dashboard** and is **social-gated** (login + tasks), and it drips a maximum of **0.01 PHRS every 12 hours**.

> **Friction: funding can't be scripted.** Because the faucet is behind web + social auth, you cannot fund a CI/throwaway key programmatically. For automated flows you must fund one key by hand and recycle it. Budget matters too: at a cap of **0.01 PHRS / 12h** and a single contract deploy costing **~0.0029 PHRS** (294,792 gas × 10 gwei), one claim only covers about three deploys. Keep deploys lean.

Check your balance:

```bash
cast balance <ADDR> --rpc-url https://atlantic.dplabs-internal.com --ether
```

## 3. Foundry configuration

Key bits of [foundry.toml](foundry.toml):

```toml
[profile.default]
solc = "0.8.24"
evm_version = "paris"        # see note below

[rpc_endpoints]
pharos = "${PHAROS_RPC_URL}"

[etherscan]
# verifier API is the SocialScan host, NOT pharosscan.xyz/api (bot-walled); see §5 and dx-feedback #4
pharos = { key = "${PHAROSSCAN_API_KEY}", url = "https://api.socialscan.io/pharos-atlantic-testnet/v1/explorer/command_api/contract", chain = 688689 }
```

- **`evm_version = "paris"`**: I pinned to Paris to stay clear of `PUSH0` (Shanghai) and transient-storage/Cancun opcodes, which newer L2-style chains sometimes don't support uniformly. Deploy + calls work fine; this is a defensive default rather than a confirmed requirement.
- Secrets live in `.env` (gitignored); `.env.example` documents the shape.

## 4. Deploying

I deploy with `forge create`, **not** `forge script`:

```bash
source .env
forge create src/TimeLockVault.sol:TimeLockVault \
  --rpc-url "$PHAROS_RPC_URL" --private-key "$PRIVATE_KEY" \
  --legacy --broadcast \
  --constructor-args 3600
```

Two Pharos/Foundry-specific gotchas here:

> **Friction: `forge script` and chain 688689 (Foundry-version dependent).** On the **Foundry 1.2.1** I originally built with, `forge script` failed immediately with `Error: Chain 688689 not supported` (before simulation even started) because the chain isn't in Foundry's registry, and no escape hatch (`--skip-simulation`, `--chain 688689`, `--legacy`, `--slow`) got past it. That's why I deploy with `forge create` (it worked first try). **Re-tested on current Foundry (1.7.1): this is fixed.** `forge script … --rpc-url <pharos>` now simulates and broadcasts cleanly against 688689, no error. So `forge create` is no longer the *only* path; it's just the one this repo uses. Full timeline + registry context: [dx-feedback.md](dx-feedback.md) #5.

> **Friction (Foundry, not Pharos, but it bit me): `--constructor-args` is variadic and will swallow trailing flags.** `--constructor-args 3600 --broadcast` silently treats `--broadcast` as noise and does a dry run. Always put `--constructor-args` **last**.

I also pass `--legacy`. The node reports `baseFeePerGas` and supports `eth_feeHistory`, so EIP-1559 partly works, but `eth_maxPriorityFeePerGas` returns `0x0` and legacy pricing is the reliable path with Foundry.

## 5. Verifying on the explorer

By the Etherscan/Blockscout convention (and `forge`'s own default), the verifier URL is the explorer's host, `https://atlantic.pharosscan.xyz/api`. That host is a Vercel frontend whose anti-bot "Security Checkpoint" fronts `/api`, so forge receives HTML, not JSON:

```
ERROR etherscan: Failed to deserialize response: expected value at line 1 column 1
res="<!DOCTYPE html> … <title>Vercel Security Checkpoint</title> …"
```

The **verification API is on a different host** (the UI and API are split across domains but share one indexer): `api.socialscan.io/pharos-atlantic-testnet/v1/explorer/command_api/contract`, documented in the Foundry contract guides (the verify step) and the SocialScan explorer page. Point forge there and it verifies first try:

```bash
forge verify-contract 0x636bF678DBBE99B2F934d5B250cc79587132c13b \
  src/TimeLockVault.sol:TimeLockVault \
  --chain-id 688689 --verifier blockscout \
  --verifier-url https://api.socialscan.io/pharos-atlantic-testnet/v1/explorer/command_api/contract \
  --constructor-args "$(cast abi-encode 'constructor(uint256)' 3600)" \
  --compiler-version 0.8.24
# Response: Contract successfully verified  →  Pass - Verified
```

> **Friction: the read API still says "not verified."** After verifying, the Etherscan-compat *read* endpoint on the same host disagrees with the explorer: `curl '…/command_api/contract?module=contract&action=getabi&address=0x636bF678…'` returns `{"message":"Contract source code not verified","status":"0"}`, even though the contract *is* verified (explorer shows it, and `forge` returned `Pass - Verified`). So any tool that checks verification programmatically via the Etherscan-style `getabi`/`getsourcecode` API will wrongly conclude it's unverified. Documented in [dx-feedback.md](dx-feedback.md) #4.

> **Friction: verifier URL co-location.** `pharosscan.xyz/api` (the conventional endpoint, and forge's natural default) is bot-walled; the working API is the differently-branded `api.socialscan.io` host. The exact command *is* documented in the Foundry contract guides, but it's omitted from the network-parameters page where you configure your toolchain, so config built from there lands on the wrong host. Documented with the fix in [dx-feedback.md](dx-feedback.md) #4.

## 6. Interaction script (viem)

- viem has no built-in Pharos chain, so I `defineChain({ id: 688689, … })` manually ([scripts/interact.ts](scripts/interact.ts)).
- Default viem transactions are accepted with **no special tx-type config**, and worth being precise here: viem defaults to **EIP-1559 (type `0x2`)**, not legacy. The on-chain deposit tx is type `0x2` (verifiable via `cast tx <hash>`: `type 2`, `maxFeePerGas 1.2 gwei`, `maxPriorityFeePerGas 0`, effective 1 gwei), and the chain accepted it fine. So Pharos takes both tx types: viem's default 1559 here, and the type-`0x0` legacy deploy that `forge --legacy` sends (§4). The `--legacy` framing applies to the `forge` path, not the viem path.

> **Friction: public RPC is flaky.** I hit intermittent `RPC Request failed` errors, especially when firing several reads in parallel via `Promise.all`. Fixes that made it reliable: bump the transport to `http(url, { retryCount: 6, retryDelay: 800, timeout: 30_000 })` and issue reads **sequentially**. Even then, an occasional cold request fails and a re-run succeeds.

## Pharos-specific friction → see dx-feedback.md

Each setup step above flags its friction inline, where it bit. Rather than re-list it, the pain points are **severity-tagged, with concrete platform-level fixes, in [dx-feedback.md](dx-feedback.md)**: that's the single source of truth. The division of labor across docs:

- **this file**: *what to configure* (params, faucet, Foundry, deploy, verify) and where each step tripped.
- **[dx-feedback.md](dx-feedback.md)**: *what hurt, severity-tagged, and how Pharos should fix it.*
- **[migration-guide.md](migration-guide.md)**: *the same chain through an Arbitrum dev's eyes: what ports, what differs.*

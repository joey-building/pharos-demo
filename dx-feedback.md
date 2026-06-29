# dx-feedback.md: Pharos developer-experience notes

Here's the developer-experience friction I ran into while building and deploying `TimeLockVault` to the Atlantic testnet, ordered by impact. I've tried to keep these constructive, because the core experience was genuinely good and most of this is fixable with docs or small platform tweaks.

**Severity tags:** **Blocker** (stops a normal step), **Annoyance** (a workaround exists but costs time), **Minor** (a papercut). The numbers are stable anchors that the other docs link to.

---

## 1. The public RPC is intermittently unreliable
**Severity: Annoyance**

**What happened.** Reads and writes failed sporadically with viem's generic `RPC Request failed`. It happened most often when I fired several reads in parallel via `Promise.all`. A clean run would work, then an identical re-run would fail on the first request and succeed on the next. Hardening the client got me a dependable run. I used `http(url, { retryCount: 6, retryDelay: 800, timeout: 30_000 })` and switched to sequential reads instead of parallel ones.

**Fix suggestion.** It would help to improve public-endpoint reliability and rate-limit headroom. Publishing per-IP limits would let developers tune their retry and concurrency settings, and a recommended retry config in the docs would go a long way. A keyed or dedicated RPC tier for builders would be a great addition too.

---

## 2. Funding can't be automated, and the drip is small
**Severity: Annoyance**

**What happened.** I funded my key through the faucet myself, so the mechanics and numbers here are first-hand and on-chain. The faucet is reached through the web dashboard and is social-gated, so a throwaway or CI key can't be funded programmatically. You fund one key by hand and recycle it. The drip is also tight relative to cost. It caps at 0.01 PHRS every 12 hours, and a single deploy used about 0.0029 PHRS (294,792 gas × 10 gwei, confirmed on-chain), so one claim covers only about three deploys. I kept the contract lean and used sub-milli-PHRS deposits.

**Fix suggestion.** A programmatic or CLI faucet, even a rate-limited one, would make automated testing much easier. Raising the per-claim amount a little would also let a developer comfortably deploy several iterations. A `cast`-friendly endpoint would be ideal.

---

## 3. Skill Engine guide: a few reliability gaps and missing skills
**Severity: Annoyance** (the engine is largely sound. The airdrop has no RPC-resilience layer, and a few high-value skills are missing.)

I had a look at the [Pharos Skill Engine guide](https://docs.pharos.xyz/tooling-and-infrastructure/pharos-skill-engine-guide), a headless CLI toolkit that an AI agent drives by running `cast` and `forge` directly. It documents a broad capability set (balance and token queries, tx send and status, gas estimation, contract read/write, event and log queries, ERC20 and contract deploy, verify, batch airdrop, and multi-language script generation), and it mostly works as documented. The gaps I noticed are reliability under load and a few absent skills.

**Reliability:**
- **Batch Airdrop (6000+ addresses).** This uses distributor contracts (`NativeDistributor.sol` / `ERC20Distributor.sol`) fed by CSV, so 6000 recipients become a series of batch txs rather than thousands of single sends. The mechanism is solid. The gap is resilience. Across many batch txs on an RPC that can fail on bursts (#1), the guide doesn't specify retry, backoff, or nonce handling, so a long run can die mid-way.
- **Deploy template.** The "Contract Deployment & Verification" skill deploys via `forge script … --broadcast`. That hard-failed on Foundry 1.2.1 (`Chain 688689 not supported`) but works on current Foundry (#5), so no change is needed on an up-to-date toolchain. A one-line "older Foundry needs `forge create`" note would still save someone the wall. (The verify half already points at the correct `api.socialscan.io` host. See #4.)

**Missing skills that would help migration:**
1. **Resilient-RPC handling** (retry, backoff, sequential issuance, nonce management). This is load-bearing under the airdrop and any parallel reads the engine already ships, so it's the highest-leverage addition.
2. **Revert / custom-error decoding.** "Why did my tx revert?" (ABI-decoding custom errors and their args) is a first-class agent question. There's a contract-read skill, but nothing yet for failed calls.
3. **Pre-flight balance check.** Confirm the wallet covers estimated gas before a deploy or airdrop, and warn that funding is manual and social-gated (#2), instead of failing mid-broadcast.
4. **Chain bootstrap.** Write the chainId 688689 entry into viem's `defineChain` and the wallet (still unregistered, #5), and default `forge` deploys to `--legacy`.

**Fix suggestion.** Adding a resilient-RPC layer beneath the airdrop and a revert-decoding skill would round things out nicely. And fixing the RPC at the platform level (#1) would fix the airdrop's reliability for free.

---

## 4. The verifier URL isn't where you configure your chain, and `pharosscan.xyz/api` is bot-walled
**Severity: Minor** (the working command is in the Foundry guides. This is really a co-location and wrong-default papercut.)

**What happened.** By Etherscan and Blockscout convention, the verifier API sits at `<explorer-host>/api`, which is also `forge`'s default, so the natural URL to try is the explorer's own host. That returns HTML, not JSON:
```
forge verify-contract … --verifier blockscout --verifier-url https://atlantic.pharosscan.xyz/api
ERROR etherscan: Failed to deserialize response: expected value at line 1 column 1
res="<!DOCTYPE html> … <title>Vercel Security Checkpoint</title> …"
```
`pharosscan.xyz` is a Vercel frontend whose anti-bot challenge fronts the whole host, `/api` included. The real verification API is a sibling host, `api.socialscan.io/pharos-atlantic-testnet/v1/explorer/command_api/contract`, and it's documented (in the Foundry "write your first token" guide, Step 5, and on the SocialScan explorer page). Point `forge` there and it verifies on the first try:
```
forge verify-contract 0x636bF678…2c13b src/TimeLockVault.sol:TimeLockVault \
  --chain-id 688689 --verifier blockscout \
  --verifier-url https://api.socialscan.io/pharos-atlantic-testnet/v1/explorer/command_api/contract \
  --constructor-args $(cast abi-encode 'constructor(uint256)' 3600) --compiler-version 0.8.24
# → Pass - Verified
```
**The residual friction is co-location.** The network-parameters page (`getting-started/network/atlantic-testnet`), where you'd configure a toolchain, lists the RPC, chainId, and the `pharosscan.xyz` explorer, but it omits the verifier URL. So config derived from there (plus `forge`'s `<explorer>/api` default) lands on the bot-walled host and fails with opaque HTML rather than a clear "wrong endpoint" message.

**And the read API disagrees with the explorer.** After verifying, a `module=contract&action=getabi` (or `getsourcecode`) query against that same `api.socialscan.io` host returns `{"message":"Contract source code not verified","status":"0"}`, even though the explorer UI and `forge` both report it verified. So anything that checks verification programmatically through the Etherscan-style read API (`cast`'s ABI fetch, block-explorer SDKs, CI gates) will wrongly conclude the contract is unverified.

**Fix suggestion.** It would help to put the verifier URL on the network-parameters page beside the RPC and chainId, with a one-line note like "verification uses `api.socialscan.io/…`, not `pharosscan.xyz/api`". Reconciling the read API so it reports verified contracts as verified would also close the loop. Two small doc nits I spotted while verifying: the "write your first token" guide shows a stray `--chain-id 688688` (the testnet is `688689`), and the explorer page's example uses the `pharos-mainnet` URL. Registering the chain (#5) would also let `forge` auto-resolve the verifier URL.

---

## 5. chainId 688689 isn't in any tooling registry yet (and the RPC hostname looks internal)
**Severity: Minor**

**What happened.** chainId 688689 is absent from chainid.network, [`ethereum-lists/chains`](https://github.com/ethereum-lists/chains), and viem/wagmi, so I hand-wrote `defineChain({ id: 688689, … })` and would hand-add it to a wallet. The RPC hostname `atlantic.dplabs-internal.com` reads like a private or internal URL, and it isn't easy to discover outside the docs. There's no `rpc.pharos.xyz`-style canonical endpoint yet.

**Footnote: the `forge script` wall, now resolved.** This same registry gap is what made `forge script … --rpc-url <pharos>` abort with `Chain 688689 not supported` on **Foundry 1.2.1**, where I first built, so I deployed with `forge create` instead. Re-tested on **Foundry 1.7.1** (the foundryup default), it's **fixed**. Current Foundry treats the unregistered chainId as a generic EVM chain and both simulates and broadcasts cleanly, so `forge create` is no longer the only deploy path. Only Foundry's hard-fail is gone, though. The registry gap still means the viem and wallet hand-wiring above, and it blocks `forge`'s verifier-URL auto-resolution (#4).

**Fix suggestion.** Contributing a Pharos chain definition to `ethereum-lists/chains` and viem/wagmi (plus an `addChain` snippet for wallets) would help a lot. Fronting the RPC with a branded, obviously-official hostname would too. Listing the RPC, chainId, and explorer in one copy-pasteable block at the top of the docs would be a nice touch. One registry PR also restores `forge`'s verifier auto-resolution and covers anyone still on older Foundry.

---

### In short, for the Pharos team
The **Solidity and on-chain behavior are solid**. The code ported with zero changes, and CLI verification works once you use the documented endpoint. The friction is all in the **dev-ops surface**. The biggest wins would be shoring up RPC reliability (#1), surfacing the real verifier URL beside the network params so people stop hitting the bot-walled `pharosscan.xyz/api` (#4), and registering chainId 688689 in the tooling registries so the viem, wallet, and verifier config stops needing hand-wiring. Thanks for reading, and for building Pharos.

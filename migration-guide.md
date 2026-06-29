# Arbitrum → Pharos: a migration guide for Solidity devs

I wrote this after actually shipping a contract (`TimeLockVault`) to the Pharos Atlantic testnet: deploying it, interacting with it, and noting the spots that tripped me up. If you've built on Arbitrum, here's what carries over, what's different, and where to watch your step. The good news up front is that most of your work comes with you.

## What migrates unchanged

**Your Solidity.** Pharos was EVM-equivalent for everything I touched. `payable`, custom errors with arguments, `block.timestamp`, low-level `call{value:}`, events, and mappings all behaved exactly as they do on Arbitrum. I compiled with solc 0.8.24 and deployed the same bytecode I'd deploy anywhere, with no Pharos-specific pragma, precompiles, or SDK. My Foundry suite passed locally, and the deployed contract behaved identically on-chain.

**Your tooling, mostly.** Foundry (`forge`, `cast`) and viem both work. `forge create`, `cast call/send/balance/receipt`, and viem's `readContract`/`writeContract`/`simulateContract` all work once you point them at the RPC. Revert decoding is the same too: viem's `ContractFunctionRevertedError` happily ABI-decodes custom errors and their args.

**The mental model.** Gas is paid in the native token (PHRS, not ETH), 18 decimals, around 10 gwei. A deploy cost me about 295k gas. Nothing exotic.

## What's different

**You can forget Arbitrum's quirks.** No `ArbSys`, no L1→L2 retryable tickets, no `arbBlockNumber()` vs `block.number` confusion, and no 7-day withdrawal delay to design around. `block.number` and `block.timestamp` are just the chain's own values. Pharos is a standalone L1-style chain rather than a rollup, so you can strip any Arbitrum precompiles.

**Network identity.** chainId is `688689`, the RPC is `https://atlantic.dplabs-internal.com`, the explorer is `https://atlantic.pharosscan.xyz` (Blockscout-style), and the token is PHRS. The chainId isn't in the usual registries yet (chainid.network, viem/wagmi), so you hand-add it to `foundry.toml`, viem's `defineChain`, and your wallet. One small note from this gap: on Foundry 1.2.1 `forge script` stopped with `Chain 688689 not supported`, so I deployed with `forge create`. On current Foundry (1.7.1) that's already resolved, since it treats an unregistered chain as a generic EVM chain. Either path works on an up-to-date toolchain.

**Fees: `--legacy` for `forge`, defaults for viem.** The node exposes `baseFeePerGas` and `eth_feeHistory` but returns `0x0` for `eth_maxPriorityFeePerGas`, so the dependable Foundry path is `--legacy` (type `0x0`). viem, on the other hand, sent its default EIP-1559 (type `0x2`) tx with no config and the chain accepted it. So the chain takes both happily. "Use legacy" is a `forge` convenience, not a chain requirement. Coming from Arbitrum, where you ignore the priority fee anyway, this is barely a change.

## Where to watch your step

**1. The public RPC can be flaky.** I saw occasional `RPC Request failed` errors, mostly when firing reads in parallel with `Promise.all`. The fix is easy: make your client defensive. In viem, use `http(url, { retryCount: 6, retryDelay: 800, timeout: 30_000 })` and issue reads sequentially. A re-run almost always succeeds.

**2. The verifier URL isn't where Foundry looks.** `forge verify-contract` against the conventional `atlantic.pharosscan.xyz/api` returns a "Vercel Security Checkpoint" HTML page rather than Blockscout JSON, because that host is a bot-walled frontend. The real verification API lives on a sibling host: `api.socialscan.io/pharos-atlantic-testnet/v1/explorer/command_api/contract`. Point `forge … --verifier blockscout` there and CLI verification works on the first try, no web UI needed. It's in the Foundry verify guide, just not on the network-params page, so it's an easy one to miss.

**3. Funding takes a little planning.** I funded my key through the faucet, so these numbers are first-hand. It's web and social-gated and caps at 0.01 PHRS every 12 hours, so you can't fund throwaway or CI keys programmatically, and at the ~0.0029 PHRS deploy cost I measured, one claim only stretches to about three deploys. The simplest approach is to fund one key by hand, reuse it, and keep your contracts lean.

**4. A `forge` gotcha worth knowing (not Pharos's fault).** `forge create`'s `--constructor-args` is variadic and quietly swallows trailing flags like `--broadcast`, leaving you with a dry run and no error. Just put `--constructor-args` last.

## Migration checklist

- [ ] Remove any Arbitrum precompile usage (`ArbSys`, etc.).
- [ ] Add chainId `688689` plus the RPC/explorer URLs to your wallet, `foundry.toml`, and viem's `defineChain`.
- [ ] Deploy with `forge create … --legacy --broadcast`, keeping `--constructor-args` last. (`forge script` also works on current Foundry.)
- [ ] Make RPC clients retry-tolerant and avoid parallel request bursts.
- [ ] Verify via CLI with `--verifier blockscout --verifier-url https://api.socialscan.io/pharos-atlantic-testnet/v1/explorer/command_api/contract`.
- [ ] Fund one key from the faucet by hand.

Bottom line: the code ports for free, and the time you'll spend is mostly on the surrounding ops, the verification endpoint, RPC reliability, funding, and wiring in an unregistered chainId. Budget your hours for the plumbing, not the Solidity. Pharos is a friendly place to build once those few things are set up.

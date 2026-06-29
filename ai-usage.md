# ai-usage.md

## What AI I used

**Claude Code** (Anthropic's CLI agent, Opus model) drove the entire build interactively in one session: scaffolding the Foundry project, writing the contract/tests/scripts, running the real deploy + interactions against the Pharos testnet, diagnosing failures, and drafting all the docs.

## What I used it for

- **Project decisions.** It proposed the contract choice (time-locked vault vs ERC-20 vs message board), the stack (Foundry + viem), and the deterministic-revert approach for the bonus, then I picked from those options.
- **Code generation.** It wrote `TimeLockVault.sol`, the Foundry test suite, the `forge` deploy script, and the viem `interact.ts` (including the custom-error revert decoder).
- **Live execution + debugging.** It ran every command against the real Pharos RPC (`cast` connectivity checks, gas estimation, the live `forge create` deploy, and the viem script) and diagnosed the real failures as they happened (see below). All on-chain results (contract address, tx hashes, gas) are from those real runs, not invented.
- **Docs.** It drafted README, setup-notes, migration-guide, and dx-feedback from the actual build log.

## What I (the human) decided / changed about its output

The honest framing: this was a pair-programming session where AI produced drafts and the genuine value-add was the **real-network feedback loop**: the docs are grounded in failures we hit, not in what the model assumed Pharos would do. Specific corrections to the AI's first instincts:

1. **`forge script` was the AI's default deploy path.** It failed live with `Chain 688689 not supported`. We didn't paper over it. We switched to `forge create` and documented the issue (now DX feedback #5, after the re-test below moved it). The AI initially also lost a deploy to `--constructor-args` swallowing `--broadcast`; we caught it by checking the nonce/balance hadn't changed, then fixed the flag order.

2. **The AI's first viem script used `Promise.all` for reads and default transport settings.** It hit intermittent `RPC Request failed`. Rather than just retrying blindly, we probed the node's fee methods with `cast rpc`, established the failures were RPC flakiness (not a 1559/legacy bug), and hardened the client (sequential reads + `retryCount: 6`). That investigation became DX feedback #1 and a migration-guide warning.

3. **Verification: first wrong, then corrected.** The AI assumed the conventional `pharosscan.xyz/api` verifier endpoint; the live attempt hit a Vercel bot-wall, and we initially documented verification as blocked. A later review pass found the verification API is on a *different* host (`api.socialscan.io`, documented in the Foundry guides' verify step all along), and verified the contract from the CLI (`Pass - Verified`). The fix wasn't to fake a badge or to treat the first failure as final; the "blocker" was simply using the wrong endpoint.

4. **Scope/honesty calls were mine.** Time-boxing to ~3h, keeping the migration guide ≤800 words, and insisting every address/hash/gas number be copied from a real run: those framing decisions shaped what the AI produced.

## Post-submission review pass

After the initial ~3h build, a follow-up review (also driven with Claude Code) tightened the submission: expanded the test suite 5 → 10 (including the multi-deposit extend-lock case and event assertions), removed a redundant tutorial and de-duplicated the docs, fixed a `--skip-simulation` inconsistency across files, corrected the Skill Engine claims against the guide, and, most consequentially, found the working verifier endpoint and **verified the contract**. The on-chain facts are unchanged and real; this pass corrected and sharpened the writeup, not the build.

## Net

AI was used for the writing. But the contract was genuinely deployed to Pharos, and every pain point I hit along the way is recorded honestly. The deploy address, tx hashes, and gas figures are all real, and every one is reproducible from the commands in [README.md](README.md) and [setup-notes.md](setup-notes.md).

/**
 * Minimal interaction script for TimeLockVault on the Pharos Atlantic testnet.
 *
 * It performs exactly what the brief asks for:
 *   1. READ: call a view function (timeLeft / balanceOf).
 *   2. WRITE: send a deposit() transaction and wait for the receipt.
 *   3. FAILING WRITE (bonus): attempt an early withdraw(), catch the revert,
 *      and decode the on-chain custom-error reason (name + args) into a clean,
 *      human-readable message instead of dumping a raw stack trace.
 *
 * Run:  npm run interact
 */
import 'dotenv/config';
import {
  createPublicClient,
  createWalletClient,
  defineChain,
  http,
  formatEther,
  parseEther,
  BaseError,
  ContractFunctionRevertedError,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

// --- Config -----------------------------------------------------------------

const RPC_URL = process.env.PHAROS_RPC_URL ?? 'https://atlantic.dplabs-internal.com';
const PRIVATE_KEY = process.env.PRIVATE_KEY as `0x${string}`;
const VAULT_ADDRESS = (process.env.VAULT_ADDRESS ??
  '0x636bF678DBBE99B2F934d5B250cc79587132c13b') as `0x${string}`;

if (!PRIVATE_KEY) throw new Error('PRIVATE_KEY missing: set it in .env');

// viem has no built-in entry for Pharos, so we define the chain ourselves.
const pharos = defineChain({
  id: 688689,
  name: 'Pharos Atlantic Testnet',
  nativeCurrency: { name: 'Pharos', symbol: 'PHRS', decimals: 18 },
  rpcUrls: { default: { http: [RPC_URL] } },
  blockExplorers: {
    default: { name: 'PharosScan', url: 'https://atlantic.pharosscan.xyz' },
  },
});

// Minimal ABI: functions we call PLUS the custom errors so viem can decode them.
const vaultAbi = [
  { type: 'function', name: 'deposit', stateMutability: 'payable', inputs: [], outputs: [] },
  {
    type: 'function',
    name: 'withdraw',
    stateMutability: 'nonpayable',
    inputs: [{ name: 'amount', type: 'uint256' }],
    outputs: [],
  },
  {
    type: 'function',
    name: 'balanceOf',
    stateMutability: 'view',
    inputs: [{ name: '', type: 'address' }],
    outputs: [{ type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'timeLeft',
    stateMutability: 'view',
    inputs: [{ name: 'user', type: 'address' }],
    outputs: [{ type: 'uint256' }],
  },
  { type: 'function', name: 'lockDuration', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
  { type: 'error', name: 'ZeroDeposit', inputs: [] },
  {
    type: 'error',
    name: 'EarlyWithdrawal',
    inputs: [
      { name: 'unlockTime', type: 'uint256' },
      { name: 'nowTime', type: 'uint256' },
    ],
  },
  {
    type: 'error',
    name: 'InsufficientBalance',
    inputs: [
      { name: 'requested', type: 'uint256' },
      { name: 'available', type: 'uint256' },
    ],
  },
  { type: 'error', name: 'TransferFailed', inputs: [] },
] as const;

const account = privateKeyToAccount(PRIVATE_KEY);
// The Pharos public RPC is occasionally flaky and dislikes bursts of parallel
// requests, so we give the transport generous retries + timeout and call reads
// sequentially below rather than with Promise.all.
const transport = http(RPC_URL, { retryCount: 6, retryDelay: 800, timeout: 30_000 });
const publicClient = createPublicClient({ chain: pharos, transport });
// No tx-type config needed: viem defaults to EIP-1559 (type 0x2) and Pharos
// accepts it. The on-chain deposit tx from this script is type 0x2 (verify with
// `cast tx <hash>`). (The `--legacy`/type-0x0 note in the docs applies to the
// `forge` deploy path, not this viem path; the chain happily takes both.)
const walletClient = createWalletClient({ account, chain: pharos, transport });

const explorerTx = (hash: string) => `${pharos.blockExplorers.default.url}/tx/${hash}`;

/**
 * Turn a viem error from a failed contract call into a friendly, one-line
 * explanation of the on-chain revert. Returns null if it wasn't a decodable
 * contract revert (so the caller can decide how to handle truly unexpected errors).
 */
function explainRevert(err: unknown): string | null {
  if (!(err instanceof BaseError)) return null;
  const revert = err.walk((e) => e instanceof ContractFunctionRevertedError);
  if (!(revert instanceof ContractFunctionRevertedError)) return null;

  const name = revert.data?.errorName ?? revert.reason ?? 'unknown';
  const args = (revert.data?.args ?? []) as readonly unknown[];

  switch (name) {
    case 'EarlyWithdrawal': {
      const [unlockTime, nowTime] = args as [bigint, bigint];
      const wait = unlockTime - nowTime;
      return `EarlyWithdrawal: funds are still locked. Unlocks at unix ${unlockTime} (in ${wait}s); chain time is ${nowTime}.`;
    }
    case 'InsufficientBalance': {
      const [requested, available] = args as [bigint, bigint];
      return `InsufficientBalance: you asked for ${formatEther(requested)} PHRS but only ${formatEther(available)} PHRS is locked.`;
    }
    case 'ZeroDeposit':
      return 'ZeroDeposit: deposit() requires a non-zero PHRS value.';
    case 'TransferFailed':
      return 'TransferFailed: the native transfer back to you failed.';
    default:
      return `${name}${args.length ? ` (${args.join(', ')})` : ''}`;
  }
}

async function main() {
  console.log(`\n🌊 Pharos Atlantic testnet (chainId ${pharos.id})`);
  console.log(`   account : ${account.address}`);
  console.log(`   vault   : ${VAULT_ADDRESS}\n`);

  // --- 1. READ --------------------------------------------------------------
  // Sequential on purpose: the public RPC is happier without parallel bursts.
  const lockDuration = await publicClient.readContract({ address: VAULT_ADDRESS, abi: vaultAbi, functionName: 'lockDuration' });
  const balanceWei = await publicClient.readContract({ address: VAULT_ADDRESS, abi: vaultAbi, functionName: 'balanceOf', args: [account.address] });
  const timeLeftBefore = await publicClient.readContract({ address: VAULT_ADDRESS, abi: vaultAbi, functionName: 'timeLeft', args: [account.address] });
  console.log('① READ');
  console.log(`   lockDuration : ${lockDuration}s`);
  console.log(`   my locked    : ${formatEther(balanceWei)} PHRS`);
  console.log(`   timeLeft     : ${timeLeftBefore}s\n`);

  // --- 2. WRITE -------------------------------------------------------------
  const depositAmount = parseEther('0.0002');
  console.log(`② WRITE: deposit ${formatEther(depositAmount)} PHRS`);
  // simulate first (idiomatic viem: catches reverts before spending gas)
  const { request } = await publicClient.simulateContract({
    account,
    address: VAULT_ADDRESS,
    abi: vaultAbi,
    functionName: 'deposit',
    value: depositAmount,
  });
  const depositHash = await walletClient.writeContract(request);
  console.log(`   tx sent  : ${depositHash}`);
  console.log(`   explorer : ${explorerTx(depositHash)}`);
  const receipt = await publicClient.waitForTransactionReceipt({ hash: depositHash });
  console.log(`   status   : ${receipt.status} (block ${receipt.blockNumber}, gas ${receipt.gasUsed})`);

  const balanceAfter = await publicClient.readContract({ address: VAULT_ADDRESS, abi: vaultAbi, functionName: 'balanceOf', args: [account.address] });
  const timeLeftAfter = await publicClient.readContract({ address: VAULT_ADDRESS, abi: vaultAbi, functionName: 'timeLeft', args: [account.address] });
  console.log(`   my locked: ${formatEther(balanceAfter)} PHRS, timeLeft ${timeLeftAfter}s\n`);

  // --- 3. FAILING WRITE (bonus) --------------------------------------------
  // We just deposited, so the lock is active -> withdraw must revert with
  // EarlyWithdrawal. We simulate the write, catch the revert, and decode it.
  console.log('③ FAILING WRITE: withdraw() while still locked (expected to revert)');
  try {
    await publicClient.simulateContract({
      account,
      address: VAULT_ADDRESS,
      abi: vaultAbi,
      functionName: 'withdraw',
      args: [balanceAfter],
    });
    console.log('   ⚠️  unexpected: withdraw did NOT revert (lock may have expired).');
  } catch (err) {
    const explained = explainRevert(err);
    if (explained) {
      console.log(`   ✅ caught & decoded on-chain revert:`);
      console.log(`      → ${explained}`);
    } else {
      // Not a contract revert we recognise, so surface a trimmed message, not a stack dump.
      console.log(`   ❗ non-revert error: ${(err as Error).message.split('\n')[0]}`);
    }
  }
  console.log('\nDone.\n');
}

main().catch((e) => {
  const be = e as { shortMessage?: string; details?: string; message?: string };
  console.error('Fatal:', be.shortMessage ?? be.message?.split('\n')[0] ?? e);
  if (be.details) console.error('Details:', be.details);
  process.exit(1);
});

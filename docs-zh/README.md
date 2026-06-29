# TimeLockVault Demo

你好！这是一个跑在 **Pharos Atlantic 测试网**上的 dapp，体量不大，但功能完整：一个按用户独立记账、对原生代币（PHRS）做锁仓的金库，外加一个 TypeScript 脚本，用来读取合约、写入合约，并且故意触发一次交易回滚，再把链上返回的回滚原因解码成一句人能看懂的话。

> **已上线 Pharos Atlantic 测试网（链 ID 688689）**
> - **合约 `TimeLockVault`：** [`0x636bF678DBBE99B2F934d5B250cc79587132c13b`](https://atlantic.pharosscan.xyz/address/0x636bF678DBBE99B2F934d5B250cc79587132c13b)
> - **部署交易：** [`0xfbe14b8c363187aad9321b4557a838eba81ee9f36d3650a23447c8474359e882`](https://atlantic.pharosscan.xyz/tx/0xfbe14b8c363187aad9321b4557a838eba81ee9f36d3650a23447c8474359e882)（block 25239193）
> - **示例写入（存入）交易：** [`0xd8bd6f38d74d63cad8c05c94300dc195c1f1b9612b88ee34768c61f79443b073`](https://atlantic.pharosscan.xyz/tx/0xd8bd6f38d74d63cad8c05c94300dc195c1f1b9612b88ee34768c61f79443b073)（block 25239434）
> - **源码：已验证** ✅ 通过 `forge verify-contract` 对接文档里给出的 `api.socialscan.io` 端点完成（在区块浏览器上显示为已验证；而常规的 `pharosscan.xyz/api` 被 bot 拦在外面，详见 [dx-feedback.md](dx-feedback.md) #4）。

---

## 仓库结构

| Path | What |
|---|---|
| [src/TimeLockVault.sol](../src/TimeLockVault.sol) | 合约本体 |
| [test/TimeLockVault.t.sol](../test/TimeLockVault.t.sol) | Foundry 测试（共 10 个，全部通过）：正常路径、四种回滚全覆盖、多次存入延长锁定的场景、部分提取，以及事件触发 |
| [script/Deploy.s.sol](../script/Deploy.s.sol) | Forge 部署脚本 |
| [scripts/interact.ts](../scripts/interact.ts) | viem 读取／写入／失败写入脚本 |
| [setup-notes.md](setup-notes.md) | Pharos 环境搭建，以及遇到的摩擦点 |
| [migration-guide.md](migration-guide.md) | Arbitrum → Pharos 开发者迁移指南 |
| [dx-feedback.md](dx-feedback.md) | 最主要的几个开发者体验痛点（按严重程度打了标签，并附上了小小的建议~希望有帮助到） |
| [ai-usage.md](ai-usage.md) | 这次任务里我是怎么使用 AI 作为我的工具的 |

---

## 我做了什么

`TimeLockVault`（[src/TimeLockVault.sol](../src/TimeLockVault.sol)）是一个面向原生代币的金库：

- **`deposit()`**（payable）：把 PHRS 锁起来。第一次存入会开启一个固定的锁定期（1 小时，在构造函数里设定）；之后每存一次，余额都会增加，同时**锁定也会顺延**。新的解锁时间（`now + lockDuration`）会把你*全部*余额重新锁住，连之前存的也一起算进去。解锁时间只能往后推，绝不会提前。
- **`withdraw(amount)`**：最多可以提取等于锁仓余额的金额，但前提是锁定期已经结束。
- **读取接口：** `balanceOf(addr)`、`unlockTimeOf(addr)`、`timeLeft(addr)`、`lockDuration()`。
- **自定义错误：** `EarlyWithdrawal(unlockTime, nowTime)`、`InsufficientBalance(requested, available)`、`ZeroDeposit()`、`TransferFailed()`。

这个交互脚本（[scripts/interact.ts](../scripts/interact.ts)，基于 viem）其实只干三件事：

1. **READ** 调用一个 view 函数（`timeLeft` / `balanceOf`）。
2. **WRITE** 发起一次 `deposit()`，并等待回执。
3. **FAILING WRITE（加分项）：** 趁还在锁定期里去尝试 `withdraw()`，捕获这次回滚，再把自定义错误（`EarlyWithdrawal` 连同它的参数）解码成清爽的一句话，而不是甩出一堆原始堆栈。

### 为什么选这个合约

我想要的是一个尽量精巧、却又能把任务要求的每个环节都跑一遍的demo：

- **读和写都很自然。** 一次存入会改变状态；余额和 timeLeft 则是再明显不过的读取。
- **失败调用是确定会发生的。** 合约会把资金锁一个小时，所以在 `deposit()` 之后立刻 `withdraw()`，在演示窗口内*必然*会以 `EarlyWithdrawal` 回滚，既不会有时序上的飘忽不定，也不用去伪造一个失败。
- **自定义错误给回滚解码提供了真正值得解析的东西。** 普通的 `require("locked")` 字符串，打印出来毫无难度。而*带参数*的自定义错误（`unlockTime`、`nowTime`）会逼着脚本真正去 ABI 解码回滚的负载，这才是有意思的地方。
- **它对应着 Pharos 文档自带的 PiggyBank/SimpleVault 示例**（一个时间锁定的金库），所以它同时也算一个真实案例，不过又是一份独立实现（按用户分别记账、错误信息更丰富）。

其实 ERC-20 是个一眼就能想到的备选，不过它的回滚太无趣了（只显现 allowance/balance 那几个字符串），而 Pharos 本身就有 StandardERC20 模板，做下来反倒学不到什么东西，所以想要demo一些更有帮助更多知识点的。

---

## 自己跑一遍

**前置条件：** [Foundry](https://book.getfoundry.sh/getting-started/installation) 和 Node ≥ 18。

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

第 5 步的预期输出（取自一次真实运行）：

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

> **注意：** 公共 Pharos RPC 节点偶尔会不太稳定，也不太吃得消成批的并行请求。脚本这边用了比较宽松的重试，读取也走顺序进行；万一某次跑下来还是以 `RPC Request failed` 挂掉，重跑一次就行。详见 [dx-feedback.md](dx-feedback.md)。

---

## 花了多少时间／停在了哪里／下一步

**时间：** 大约 3 小时，落在 3 到 4 小时的区间里。

**已经完成的：** 合约和它的测试、向 Pharos Atlantic 的一次线上部署、带回滚解码的读取／写入／失败写入脚本，以及全部五份必交文档。源码验证是在后面一个简短的环节里补上的。

**关于验证：** 合约已经在区块浏览器上验证通过（`Pass - Verified`）。坑在于：惯例上的验证器端点（`pharosscan.xyz/api`）被 bot 拦住了，真正能用的 API 在另一个主机（`api.socialscan.io`）上。完整说明（包括读取 API 仍把它报成「not verified」的那个小毛病）都写在 [dx-feedback.md](dx-feedback.md) #4 里。我最初正是卡在被 bot 拦住的端点这儿停了下来，之后才找到能用的 URL 并完成验证（见 [ai-usage.md](ai-usage.md)）。

**如果时间允许，一些我想展开的事项：**
1. 给脚本加一条 `withdraw-after-unlock` 的正常路径分支（以 `timeLeft == 0` 为条件），这样跑一遍就能完整展示整个生命周期。
2. 给 [`ethereum-lists/chains`](https://github.com/ethereum-lists/chains) 提一条链 ID `688689` 的条目，这样 viem/wagmi、各种钱包，还有 `forge` 的验证器 URL 就都能自动解析，省去手动接线（见 [dx-feedback.md](dx-feedback.md) #5）。我一开始在 `forge script` 上撞到的 `Chain 688689 not supported` 那堵墙，其实是旧版 Foundry 的毛病，在当前版本上已经不会再出现了。
3. 加一个轻量的、连了钱包的前端（viem 配上一个 connect / deposit / withdraw 页面，复用本仓库的 ABI 和回滚解码器）。重点不在于 UI 做得多漂亮，而是把命令行这条路永远碰不到的浏览器层和钱包层 DX 给暴露出来，这又能喂出几条新的 `dx-feedback.md` 条目：把链 ID 688689 添加进钱包、在 `eth_maxPriorityFeePerGas: 0x0` 的情况下钱包是怎么显示手续费的，以及公共 RPC 有没有为浏览器源设置 CORS 头。

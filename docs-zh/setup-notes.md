# setup-notes.md：在 Pharos Atlantic 测试网上部署 DApp

下面记录的是我为了让这个仓库顺利部署到 Pharos 并与之交互，真正动手做过的全部配置。外加我在 Pharos 上踩到的那些特有痛点。至于通用的 Solidity/Foundry 配置，这里就默认你已经熟门熟路了噢

## 1. 网络参数

下面这些值你会到处用到（钱包、脚本、`foundry.toml` 里都要填）：

| Param | Value |
|---|---|
| Network name | Pharos Atlantic testnet |
| RPC endpoint | `https://atlantic.dplabs-internal.com` |
| Chain ID | `688689` |
| Native token | `PHRS` (18 decimals) |
| Block explorer | `https://atlantic.pharosscan.xyz` |
| Explorer flavor | Blockscout-style (`/address/…`, `/tx/…`) |

动手之前，我先用 CLI 确认了这条网络确实活着：

```bash
cast chain-id     --rpc-url https://atlantic.dplabs-internal.com   # 688689
cast block-number --rpc-url https://atlantic.dplabs-internal.com   # ~25,238,900 at time of build
cast gas-price    --rpc-url https://atlantic.dplabs-internal.com   # 10000000000 (10 gwei)
```

> **摩擦点：RPC 主机名一点都不直观。** `dplabs-internal.com` 怎么看都像个私有或内部地址，你压根猜不出来，它只在文档里出现过（外加 Pharos Skill Engine 的 `assets/networks.json` 里）。Pharos 并没有提供一个「像官方那样」的 `rpc.pharos.xyz`。所以请仔细核对，确保一字不差地复制对了。

## 2. 领取测试用 PHRS（水龙头）

这次构建的部署私钥，是我自己用水龙头领来的。水龙头要通过 **Pharos 测试网网页 dashboard** 进入，而且设了**社交门槛**（要登录、要完成任务），每 12 小时最多只能领 **0.01 PHRS**。

> **摩擦点：注资没法走脚本。** 水龙头藏在网页加社交认证后面，所以你没办法用程序给 CI 或一次性私钥注资。要跑自动化流程，只能先手动给某个私钥充好钱，然后反复复用。预算这块也得留心：水龙头每 12 小时最多放 **0.01 PHRS**，而单次合约部署就吃掉了 **~0.0029 PHRS**（294,792 gas × 10 gwei），领一次也就够部署三次左右。所以部署时能省则省。

查看余额：

```bash
cast balance <ADDR> --rpc-url https://atlantic.dplabs-internal.com --ether
```

## 3. Foundry 配置

[foundry.toml](../foundry.toml) 里的关键片段：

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

- **`evm_version = "paris"`**：我特意把版本钉在 Paris，为的是避开 `PUSH0`（Shanghai）以及瞬态存储这类 Cancun 操作码，因为这些较新的 L2 风格链对它们的支持有时并不统一。实测下来部署和调用都没问题。这更多是一个保守起见的默认设置，并不是确认过的硬性要求。
- 密钥都放在 `.env` 里（已加进 gitignore），`.env.example` 则说明了它该长什么样。

## 4. 部署

我是用 `forge create` 来部署的，**而不是** `forge script`：

```bash
source .env
forge create src/TimeLockVault.sol:TimeLockVault \
  --rpc-url "$PHAROS_RPC_URL" --private-key "$PRIVATE_KEY" \
  --legacy --broadcast \
  --constructor-args 3600
```

这里有两个 Pharos/Foundry 特有的摩擦点要提醒一下：

> **摩擦点：`forge script` 与链 688689（跟 Foundry 版本有关）。** 在我最初用的 **Foundry 1.2.1** 上，`forge script` 会立刻报错 `Error: Chain 688689 not supported`（连模拟都还没开始就挂了），原因是这条链不在 Foundry 的注册表里，而且我试过的各种后门参数（`--skip-simulation`、`--chain 688689`、`--legacy`、`--slow`）一个都绕不过去。这就是我改用 `forge create` 来部署的缘由（它一次就成了）。**在当前的 Foundry（1.7.1）上重新测了一遍：问题已经修好了。** `forge script … --rpc-url <pharos>` 现在能针对 688689 干净利落地完成模拟与广播，不再报错。所以 `forge create` 已经不是*唯一*的路子了，它只是这个仓库恰好选用的那条。完整的来龙去脉加注册表背景，见 [dx-feedback.md](dx-feedback.md) #5。

> **摩擦点（这其实是 Foundry 的问题，不怪 Pharos！！）：`--constructor-args` 是可变参数，会把后面跟着的 flag 顺手吞掉。** 写成 `--constructor-args 3600 --broadcast`，它会不声不响地把 `--broadcast` 当成无关内容，于是只跑了一次 dry run。所以记得永远把 `--constructor-args` 放在**最后**。

我还额外传了 `--legacy`。节点会报告 `baseFeePerGas` 也支持 `eth_feeHistory`，可见 EIP-1559 算是部分可用，但 `eth_maxPriorityFeePerGas` 返回的是 `0x0`，因此在 Foundry 下走 legacy 定价才是稳妥的选择。

## 5. 在区块浏览器上做源码验证

按照 Etherscan/Blockscout 的惯例（也是 `forge` 自己的默认行为），verifier URL 就应该是区块浏览器的主机，也就是 `https://atlantic.pharosscan.xyz/api`。可这个主机是个 Vercel 前端，它的反爬虫「Security Checkpoint」就挡在 `/api` 前面，结果 forge 拿到的是 HTML 而不是 JSON：

```
ERROR etherscan: Failed to deserialize response: expected value at line 1 column 1
res="<!DOCTYPE html> … <title>Vercel Security Checkpoint</title> …"
```

**验证 API 其实在另一个主机上**（UI 和 API 被拆到了不同域名，但底层共用同一个 indexer）：`api.socialscan.io/pharos-atlantic-testnet/v1/explorer/command_api/contract`，这一点在 Foundry 的合约指南（verify 那一步）和 SocialScan 的区块浏览器页面里都有记载。把 forge 指过去，一次就验证成功了：

```bash
forge verify-contract 0x636bF678DBBE99B2F934d5B250cc79587132c13b \
  src/TimeLockVault.sol:TimeLockVault \
  --chain-id 688689 --verifier blockscout \
  --verifier-url https://api.socialscan.io/pharos-atlantic-testnet/v1/explorer/command_api/contract \
  --constructor-args "$(cast abi-encode 'constructor(uint256)' 3600)" \
  --compiler-version 0.8.24
# Response: Contract successfully verified  →  Pass - Verified
```

> **摩擦点：read API 依旧说「未验证」。** 验证完成后，同一主机上那个兼容 Etherscan 的*读取*端点却跟区块浏览器对不上号：`curl '…/command_api/contract?module=contract&action=getabi&address=0x636bF678…'` 返回的是 `{"message":"Contract source code not verified","status":"0"}`，可这个合约*明明*已经验证过了（区块浏览器上显示已验证，`forge` 也返回了 `Pass - Verified`）。这就意味着，任何想通过 Etherscan 风格的 `getabi`/`getsourcecode` API 用程序去检查验证状态的工具，都会误判它没验证。详见 [dx-feedback.md](dx-feedback.md) #4。

> **摩擦点：verifier URL 不在你以为的那个地方。** `pharosscan.xyz/api`（也就是惯例端点，同时也是 forge 的天然默认值）被反爬虫挡死了，真正能用的 API 是品牌完全不一样的 `api.socialscan.io` 主机。这条正确命令*确实*写在 Foundry 的合约指南里，但偏偏在你配置工具链时会去看的那个「网络参数页面」上漏掉了，于是照着那页搭出来的配置就会落到错误的主机上。修复方案和这个坑一起记在 [dx-feedback.md](dx-feedback.md) #4。

## 6. 交互脚本（viem）

- viem 没有内置 Pharos 链，所以我手动用 `defineChain({ id: 688689, … })` 自己定义了一个（[scripts/interact.ts](../scripts/interact.ts)）。
- viem 的默认交易**不需要任何特殊的 tx-type 配置**就能被链接受，这里有必要说得更准确些：viem 默认走的是 **EIP-1559（type `0x2`）**，而不是 legacy。链上那笔 deposit 交易就是 type `0x2`（用 `cast tx <hash>` 一查便知：`type 2`、`maxFeePerGas 1.2 gwei`、`maxPriorityFeePerGas 0`，实际生效 1 gwei），链照样顺利收下了。可见 Pharos 两种 tx 类型都收：既收这里 viem 默认的 1559，也收 `forge --legacy` 发出的 type-`0x0` legacy 部署（§4）。所以 `--legacy` 这套说法只针对 `forge` 那条路径，跟 viem 这条路径无关。

> **痛点：公共 RPC 不太稳。** 我碰到过间歇性的 `RPC Request failed` 报错，尤其是用 `Promise.all` 并行打出去好几个读取请求的时候。最后让它稳下来的办法是：把 transport 调成 `http(url, { retryCount: 6, retryDelay: 800, timeout: 30_000 })`，并且**改成串行**发读取请求。虽然偶尔还是会有一个冷请求失败，但是重跑一次就好了~

## Pharos 开发者体验反馈 → 见 dx-feedback.md

上面每个配置步骤都在它真正出问题的地方就标记了对应的痛点。所以就没有这里再罗列一遍，我选择把这些痛点**按严重程度打好标签、配上具体的平台级修复方案，统一收进 [dx-feedback.md](dx-feedback.md)**，想要只有一个单一事实来源。为了更容易理解，几份文档的分工是这样的：

- **本文件**：*要配置什么*（参数、水龙头、Foundry、部署、验证），以及每一步具体卡在了哪儿。
- **[dx-feedback.md](dx-feedback.md)**：*哪里让人难受、按严重程度打了标签，以及奉上了我的小小建议关于Pharos可以怎么修。*
- **[migration-guide.md](migration-guide.md)**：*换一位 Arbitrum 开发者的视角来看同一条链：哪些能直接照搬而哪些有差别。*

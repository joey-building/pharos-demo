# dx-feedback.md：Pharos 开发者体验记录

下面记录的是我在把 `TimeLockVault` 构建并部署到 Atlantic 测试网过程中遇到的一些开发者体验上的磕绊，按影响大小排序。我尽量写得偏建设性一些，因为核心体验其实相当不错，所以这里大多数问题靠补文档或者小改一下平台就能解决。

**严重度标签：** **阻断 (Blocker)**（卡住正常流程走不下去）、**烦扰 (Annoyance)**（有办法绕过去，但要搭时间）、**小瑕 (Minor)**（一点小别扭）。这些编号是固定锚点所以其他文档会引用它们~

---

## 1. 公共 RPC 时好时坏

**严重度：烦扰 (Annoyance)**

**遇到的情况。** 读和写都会偶尔失败，viem 只给出一个笼统的 `RPC Request failed`。这种情况在我用 `Promise.all` 并行发起多个读取时最容易出现。同一段代码一次性能干净跑完，紧接着原样重跑一遍却会在第一个请求上失败，再跑一次又好了。把客户端加固之后才稳定下来。我用的是 `http(url, { retryCount: 6, retryDelay: 800, timeout: 30_000 })`，并把并行读取改成了串行。

**修复建议。** 把公共端点的可靠性和限流余量提上去会很有帮助。如果能公布每 IP 的限额，开发者就能据此调好自己的重试和并发参数；文档里直接给一份推荐的重试配置也会省事不少。另外，给开发者提供一个带密钥的或者专用的 RPC 档位，也会是个不错的补充。

---

## 2. 充值没法自动化，发放额度也偏小

**严重度：烦扰 (Annoyance)**

**遇到的情况。** faucet 我是自己走 dashboard 领的，下面的机制和数字都是第一手的。它有社交验证门槛，所以临时密钥或 CI 密钥没法用程序自动充值，只能手动给一个密钥充值再反复用。发放额度也偏紧：每 12 小时最多 0.01 PHRS，而单次部署就花掉了约 0.0029 PHRS（294,792 gas × 10 gwei，已在链上确认），领一次也就够部署三次左右。所以我尽量把合约写精简，存款也都控制在亚毫 PHRS 这个量级。

**修复建议。** 哪怕是一个带限流的可编程faucet或者 CLI faucet，也能让自动化测试轻松很多。把单次领取额度稍微往上调一点，开发者也能从容地多部署几个迭代版本。最理想的是给一个对 `cast` 友好的端点！

---

## 3. Skill Engine 指南：几处可靠性短板和缺失的 skill

**严重度：烦扰 (Annoyance)**（引擎本身基本扎实，问题在于空投缺一层 RPC 弹性，还少了几个挺有用的 skill。）

我看了一下 [Pharos Skill Engine 指南](https://docs.pharos.xyz/tooling-and-infrastructure/pharos-skill-engine-guide)，这套CLI 工具集，由 AI agent 直接调用 `cast` 和 `forge` 来驱动。它覆盖的能力面很广（余额和代币查询、发交易和查状态、gas 估算、合约读写、事件和日志查询、ERC20 和合约部署、verify、批量空投，还有多语言脚本生成），而且基本都跟文档描述的一样能用。我注意到的短板主要是高负载下的可靠性，以及几个缺掉的可能有帮助的 skill。

**可靠性：**
- **批量空投（6000+ 地址）。** 这块用的是靠 CSV 喂数据的分发合约（`NativeDistributor.sol` / `ERC20Distributor.sol`），把 6000 个接收方拆成一连串批量交易，而不是几千笔单发，机制是靠谱的。短板在于弹性。在一个突发流量下就可能失败的 RPC（#1）上连发很多批量交易，指南却没说怎么做重试、退避或 nonce 管理，所以跑得久了很可能中途就挂了。
- **部署模板。**「Contract Deployment & Verification」这个 skill 是用 `forge script … --broadcast` 来部署的。它在 Foundry 1.2.1 上会直接挂掉（`Chain 688689 not supported`），但在当前 Foundry 上能正常跑（#5），所以只要工具链是最新的就不用改。只需要加一句「旧版 Foundry 得用 `forge create`」的提示就能帮助到devs了。（verify 那半边已经指向了正确的 `api.socialscan.io` 主机，见 #4。）

**对迁移有帮助、但目前缺失的 skill：**
1. **弹性 RPC 处理**（重试、退避、串行发送、nonce 管理）。空投以及引擎本身已经带的那些并行读取都压在这上面，所以这是性价比最高的一项补充。
2. **revert / 自定义错误解码。**「我这笔交易为什么 revert 了？」（对自定义错误及其参数做 ABI 解码）是 agent 会问的头等问题。现在有合约读取的 skill，但还没有针对失败调用的。
3. **预检余额检查。** 在部署或空投之前先确认钱包余额够付估算出来的 gas，并提示充值是手动的、有社交门槛的（#2），免得跑到广播一半才失败。
4. **链引导。** 把 chainId 688689 这条写进 viem 的 `defineChain` 和钱包里（目前都还没注册，#5），并让 `forge` 部署默认带上 `--legacy`。

**修复建议。** 在空投底下垫一层弹性 RPC，再加一个 revert 解码的 skill，这套东西就收尾得很完整了。而如果能在平台层面把 RPC 修好（#1），空投的可靠性也就顺带增加了。

---

## 4. 验证器 URL 不在pharos配置链的那个页面上，而 `pharosscan.xyz/api` 又被机器人防护挡住了

**严重度：小瑕 (Minor)**（能用的命令 Foundry 指南里有。这其实就是放错位置加默认值不对的小别扭。）

**遇到的情况。** 按 Etherscan 和 Blockscout 的惯例，验证器 API 都在 `<explorer-host>/api`，这也正是 `forge` 的默认值，所以最自然会去试的就是区块浏览器自己那个主机。结果它返回的是 HTML 而不是 JSON：
```
forge verify-contract … --verifier blockscout --verifier-url https://atlantic.pharosscan.xyz/api
ERROR etherscan: Failed to deserialize response: expected value at line 1 column 1
res="<!DOCTYPE html> … <title>Vercel Security Checkpoint</title> …"
```
`pharosscan.xyz` 是个 Vercel 前端，它的反机器人挑战挡在整个主机前面，`/api` 也一样被挡。真正的验证 API 在一个同级主机上，`api.socialscan.io/pharos-atlantic-testnet/v1/explorer/command_api/contract`，而且是有文档的（在 Foundry「write your first token」指南第 5 步，以及 SocialScan 区块浏览器页面上）。把 `forge` 指过去，一次就验证通过：
```
forge verify-contract 0x636bF678…2c13b src/TimeLockVault.sol:TimeLockVault \
  --chain-id 688689 --verifier blockscout \
  --verifier-url https://api.socialscan.io/pharos-atlantic-testnet/v1/explorer/command_api/contract \
  --constructor-args $(cast abi-encode 'constructor(uint256)' 3600) --compiler-version 0.8.24
# → Pass - Verified
```
**剩下的那点摩擦，在于这两样东西没放在一起。** 网络参数页面（`getting-started/network/atlantic-testnet`），也就是你配工具链时会去看的地方，列了 RPC、chainId 和 `pharosscan.xyz` 区块浏览器，却偏偏漏了验证器 URL。于是照着这页推出来的配置（再叠上 `forge` 那个 `<explorer>/api` 的默认值）就会落到被机器人防护挡住的主机上，然后吐出一段看不懂的 HTML 报错，而不是明明白白告诉你「端点搞错了」。

**而且读取 API 跟区块浏览器还对不上。** 验证完之后，对着同一个 `api.socialscan.io` 主机发一次 `module=contract&action=getabi`（或者 `getsourcecode`）查询，返回的却是 `{"message":"Contract source code not verified","status":"0"}`，可区块浏览器 UI 和 `forge` 明明都说它已经验证了。所以任何走 Etherscan 风格读取 API 来用程序判断验证状态的东西（`cast` 拉 ABI、各种区块浏览器 SDK、CI 关卡）都会被误导，以为这合约没验证。

**修复建议。** 把验证器 URL 放到网络参数页面上，就摆在 RPC 和 chainId 旁边，再加一句话，比如「验证走的是 `api.socialscan.io/…`，不是 `pharosscan.xyz/api`」，会很有帮助。把读取 API 对齐一下，让它把已验证的合约如实报成已验证，这个闭环也就补上了。验证过程中我还顺手发现两个小文档瑕疵：「write your first token」指南里有个写错的 `--chain-id 688688`（测试网应该是 `688689`），区块浏览器页面的示例则用成了 `pharos-mainnet` 的 URL。另外，把这条链注册了（#5），也能让 `forge` 自动解析出验证器 URL。

---

## 5. chainId 688689 目前还没进任何工具注册表（而且 RPC 主机名看着像内部地址）

**严重度：小瑕 (Minor)**

**遇到的情况。** chainId 688689 在 chainid.network、[`ethereum-lists/chains`](https://github.com/ethereum-lists/chains) 和 viem/wagmi 里都查不到，所以我手写了 `defineChain({ id: 688689, … })`，往钱包里加也得手动加。RPC 主机名 `atlantic.dplabs-internal.com` 读起来就像个私有或内部 URL，文档之外也不太好找到。目前还没有 `rpc.pharos.xyz` 那种一看就规范的官方端点。

**脚注：`forge script` 那道墙，现已解决。** 同样是这个注册表缺口，导致 `forge script … --rpc-url <pharos>` 在我最初构建用的 **Foundry 1.2.1** 上以 `Chain 688689 not supported` 直接中止，所以我当时改用了 `forge create` 来部署。换到 **Foundry 1.7.1**（foundryup 的默认版本）重测，**已经修复**了。当前 Foundry 会把这个未注册的 chainId 当成一条通用 EVM 链来处理，模拟和广播都很干净，所以 `forge create` 不再是唯一的部署路径。不过消失的只是 Foundry 那个硬失败而已。注册表缺口还在，所以上面 viem 和钱包那些手动接线还是省不掉，它也会卡住 `forge` 验证器 URL 的自动解析（#4）。

**修复建议。** 给 `ethereum-lists/chains` 和 viem/wagmi 提一份 Pharos 链定义（再附一段给钱包用的 `addChain` 代码片段），会帮上大忙。给 RPC 套一个带品牌、一眼就看得出是官方的主机名，也会很有帮助噢。在文档最上面用一个能直接复制粘贴的代码块，把 RPC、chainId 和区块浏览器一并列出来，会是个很贴心的细节。一个注册表 PR 同时还能把 `forge` 的验证器自动解析恢复回来，以便照顾到那一些还在用旧版 Foundry 的人。

---

### 给 Pharos 团队的总结

**Solidity 和链上行为这部分很扎实**。代码零改动就移植过来了，CLI 验证也只要用文档里写明的那个端点就能跑通。摩擦其实全集中在 **dev-ops 这一层**。收益最大的几件事，应该是：把 RPC 的可靠性夯实（#1）；把真正的验证器 URL 摆到网络参数旁边，好让大家别再撞上被机器人防护挡住的 `pharosscan.xyz/api`（#4）；以及把 chainId 688689 注册进各个工具注册表，这样 viem、钱包和验证器的配置就不用再手动接线了。感谢你们读到这里，也谢谢你们给了我笔试的机会 :)

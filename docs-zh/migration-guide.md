# Arbitrum → Pharos：写给 Solidity 开发者的迁移指南

这份指南是我真正把一个合约（`TimeLockVault`）部署到 Pharos Atlantic 测试网之后整理出来的：从部署、交互，到把几个把我绊住的地方都记了下来。如果你之前在 Arbitrum 上做过东西，这篇会帮你理清哪些可以照搬、哪些不一样，以及哪些地方得多留个心眼。绝大部分的活儿都能原封不动地带过来嘿嘿

## 哪些可以原样迁移

**你的 Solidity 代码。** 就我用到的范围来说，Pharos 在所有地方都是 EVM 等价的。`payable`、带参数的自定义错误、`block.timestamp`、底层的 `call{value:}`、事件、mapping，表现跟 Arbitrum 上一模一样。我用 solc 0.8.24 编译，部署的字节码跟我在别处部署的没有任何区别，不需要什么 Pharos 专属的 pragma、预编译合约或者 SDK。我的 Foundry 测试套件在本地全部跑通，部署上链之后合约的行为也分毫不差。

**你的工具链，基本上也都能用。** Foundry（`forge`、`cast`）和 viem 都没问题。只要把它们指向对应的 RPC 端点，`forge create`、`cast call/send/balance/receipt`，以及 viem 的 `readContract`/`writeContract`/`simulateContract` 就都能正常跑。revert 的解码也照旧：viem 的 `ContractFunctionRevertedError` 能很顺利地用 ABI 把自定义错误连同它的参数一起解出来。

**The Mental Model** Gas 用原生代币支付（是 PHRS，不是 ETH），18 位小数，Gas 价格大概在 10 gwei。我这次部署花了大约 295k Gas。

## 哪些地方不一样

**Arbitrum 的那些小小注意事项可以忘掉了。** 没有 `ArbSys`，没有 L1→L2 的 retryable ticket，不用再纠结 `arbBlockNumber()` 和 `block.number` 到底用哪个，也不用围着 7 天提现延迟去做设计。`block.number` 和 `block.timestamp` 就是这条链自己的值。Pharos 是一条独立的、L1 风格的链，而不是 Rollup，所以你可以把那些 Arbitrum 预编译合约统统拿掉。

**网络标识。** 链 ID 是 `688689`，RPC 是 `https://atlantic.dplabs-internal.com`，区块浏览器是 `https://atlantic.pharosscan.xyz`（Blockscout 风格），代币是 PHRS。这个链 ID 目前还没被收进常见的注册表（chainid.network、viem/wagmi），所以得你自己手动把它加到 `foundry.toml`、viem 的 `defineChain` 还有钱包里。正是这个空缺带来了一个小提醒：在 Foundry 1.2.1 上，`forge script` 会直接报 `Chain 688689 not supported` 停掉，所以我当时改用 `forge create` 来部署。不过在现在的 Foundry（1.7.1）上这个问题已经没了，因为它会把未注册的链当成通用 EVM 链来处理。总之只要工具链够新，两条路都走得通。

**手续费：`forge` 加 `--legacy`，viem 用默认就行。** 节点会暴露 `baseFeePerGas` 和 `eth_feeHistory`，但 `eth_maxPriorityFeePerGas` 返回的是 `0x0`，所以 Foundry 这边最稳的做法就是加 `--legacy`（也就是 `0x0` 类型的 legacy 交易）。而 viem 那边，什么都不配，直接发出它默认的 EIP-1559（`0x2` 类型）交易，链也照单全收。所以这条链其实两种都认。用 legacy是为了 `forge` 用着省事，并不是链本身的硬性要求。况且从 Arbitrum 过来的话，你本来就不怎么管优先费所以这点改动几乎可以忽略。

## 哪些地方要多留个心眼

**1. 公共 RPC 偶尔会报错。** 我时不时会碰到 `RPC Request failed` 错误，大多是在用 `Promise.all` 并行发读请求的时候。解决起来不难：把客户端写得"皮实"一点。在 viem 里，用 `http(url, { retryCount: 6, retryDelay: 800, timeout: 30_000 })`，并且把读请求改成一个一个顺序发。重跑一次基本上都能成。

**2. 源码验证的 URL 不在 Foundry 默认去找的地方。**`forge verify-contract` 指向常规的 `atlantic.pharosscan.xyz/api` 时，返回的是一个「Vercel Security Checkpoint」的 HTML 页面，而不是 Blockscout 的 JSON，因为那个 host 是个带机器人防护墙的前端。真正的验证 API 在一个同级 host 上：`api.socialscan.io/pharos-atlantic-testnet/v1/explorer/command_api/contract`。把 `forge … --verifier blockscout` 指过去，命令行一次就能验证成功，完全用不着网页 UI。这个地址其实在 Foundry 的 verify 指南里写着，只是没出现在网络参数那一页上，所以很容易看漏。

**3. 领水得稍微计划一下。** 我的私钥是自己用 faucet 领的，这里的数字也都是第一手测出来的。faucet 是网页加社交门槛的那种，每 12 小时最多只放 0.01 PHRS，所以你没办法用程序给一次性或者 CI 的私钥充值，而且按我实测约 0.0029 PHRS 的部署成本算，领一次也就够部署三次左右。最省事的办法就是手动给一个私钥充值，然后反复用它，同时把合约写得精简一些。

**4. 一个值得知道的 `forge` 小坑（这个不怪 Pharos）。**`forge create` 的 `--constructor-args` 是可变参数的，它会悄悄把后面跟着的标志（比如 `--broadcast`）一并吞掉，结果就是你只跑了一次 dry run，还一点报错都没有。把 `--constructor-args` 放到最后就行了~

## 迁移检查清单

- [ ] 移除所有 Arbitrum 预编译合约的用法（`ArbSys` 之类）。
- [ ] 把链 ID `688689` 连同 RPC/区块浏览器的 URL 加到钱包、`foundry.toml` 和 viem 的 `defineChain` 里。
- [ ] 用 `forge create … --legacy --broadcast` 部署，记得把 `--constructor-args` 放在最后。（在当前的 Foundry 上 `forge script` 也能用。）
- [ ] 让 RPC 客户端能容忍重试，别一下子并发一大批请求。
- [ ] 用命令行验证，加上 `--verifier blockscout --verifier-url https://api.socialscan.io/pharos-atlantic-testnet/v1/explorer/command_api/contract`。
- [ ] 手动从faucet给一个私钥领水。

TLDR：代码这一块基本是零成本平移过来的，你真正要花的时间主要在周边的运维上，也就是源码验证的端点、RPC 的稳定性、领水，以及把一条未注册的链 ID 接进来。所以把工时留给这些"管道"上的杂活，而不是 Solidity 本身。等这几件事都收拾妥当，Pharos 其实是个挺让人省心的开发环境 （感谢Pharos团队:D)

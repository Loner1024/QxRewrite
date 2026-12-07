# 更新 Quantumult X 私有订阅

设备应关联 Worker 的完整配置地址，不要直接导入仓库根目录的 `QuantumultX.conf`。仓库中的文件含私有字段占位符，不能单独使用。

## 日常更新

1. 修改根目录 `QuantumultX.conf` 的地区组、策略或规则引用。不要删除或移动四个 `{{…}}` 占位符。
2. 首次检出或依赖锁文件变化后，在仓库根目录运行 `npm ci --prefix worker`，再运行 `node --test`。其他修改只需运行测试。
3. 将修改推送到 GitHub 的 `master` 分支。
4. 在 QX 中刷新关联的完整配置，或等待客户端检查更新。修改规则列表内容时，刷新对应的规则资源。

修改配置和规则不需要重新部署 Worker，也不依赖 Mac 在线。两台设备分别拉取，生效时间可能不同。GitHub Raw 的缓存可能延迟新提交的可见时间。

只有修改 `worker/subscription.mjs` 或部署设置时，才需要重新部署 Worker。此仓库的 CI 运行测试，不自动部署。

## 首次部署

完整订阅包含机场凭据和 MITM 私钥。不要将 Secrets 文件、生成的配置或带令牌的订阅地址提交到 Git、公开评论或测试日志。

1. 在 `worker` 目录运行 `npm ci`，再运行 `npx wrangler login` 登录部署账号。
2. 在仓库本地忽略目录 `.amp/in/` 中准备权限为 `0600` 的 `secrets.json`。部署只需要两个 Secret：
   - `SUBSCRIPTION_TOKEN`：用密码学安全随机数生成器生成的 32 字节随机值，编码为 64 个小写十六进制字符。
   - `PRIVATE_CONFIG`：JSON 字符串，含下面四个字符串字段。

| 字段 | 内容 |
| --- | --- |
| `SERVER_REMOTE` | 原配置 `[server_remote]` 的完整订阅行，以换行分隔，保留标签、解析器和启用参数 |
| `DOH_SERVER` | 个人 DoH HTTPS 地址 |
| `MITM_PASSPHRASE` | 原 MITM 证书密码 |
| `MITM_P12` | 原 MITM 证书的 Base64 内容 |

3. 运行 `npm run check` 检查打包。确认公开模板已推送到 `master`。
4. 在 `worker` 目录运行 `npx wrangler deploy --secrets-file ../.amp/in/secrets.json`。部署前确认所选 Cloudflare 账号。
5. 组合订阅地址：`https://qx.uniix.link/profile.conf?token=<SUBSCRIPTION_TOKEN>`。只使用 HTTPS。将地址保存到私有位置，再移除临时 Secrets 文件。

Worker 同时绑定自定义域名 `qx.uniix.link`（Cloudflare Worker Custom Domain），用于避开 `workers.dev` 被 DNS 污染或不可达的情况；`workers.dev` 地址仍保留。自定义域名的 DNS 记录和证书由 Cloudflare 自动管理。
6. 备份两台设备当前配置，在 QX 中关联该地址。选择“关联配置”，不要只做一次性下载导入。
7. 更新资源，检查地区组中的节点、常用网站的请求记录，以及 MITM 证书信任状态。证书信任需要分别在两台设备上配置。

部署后必须实测客户端刷新，以及刷新后是否保留当前节点选择。HTTP 接口测试不能代替 QX 实机验证。

## 更新凭据和撤销访问

在 Cloudflare 的 Worker 设置中更新 `PRIVATE_CONFIG` Secret，可更换机场订阅、个人 DNS 或证书，不需要修改公开配置。

订阅地址泄露时，立即轮换 `SUBSCRIPTION_TOKEN` 并在两台设备上重新关联。如果地址可能被他人下载，还应重置机场订阅，并更换 MITM 证书及设备上的信任。只轮换访问令牌不能撤销已下载的凭据。

## 排查刷新失败

| HTTP 状态 | 含义 |
| --- | --- |
| `200` | 已合并的完整配置 |
| `404` | 路径、方法或访问令牌不匹配 |
| `502` | GitHub 拉取失败或模板结构不完整 |
| `503` | Worker Secret 缺失或格式无效 |

接口不会用空配置代替失败，也不会回传内部异常或凭据。它检查占位符、区段和兜底规则，不是完整的 QX 语法解释器。推送前仍需通过仓库测试，并在 QX 检查实际解析结果。

Worker 固定读取本仓库 `master/QuantumultX.conf`，不接受请求参数指定上游地址。每次鉴权成功后读取公开模板，在内存中填入 Secrets，然后返回禁止缓存的响应。没有数据库、私有配置缓存或构建产物存储。代价是 GitHub 不可达时，这次刷新会失败。

`wrangler.jsonc` 关闭 Worker 持久日志、调用日志、追踪和 Logpush，代码不输出日志。不要开启实时 Tail、额外请求日志或缓存规则来记录带令牌的地址。Cloudflare 仍是处理请求和解密 Secrets 的受信任服务商，这些设置不等于平台完全不保留任何元数据。

此方案采用请求时合并，避免在 GitHub Actions 中处理凭据、保存完整配置产物。公开模板更新无需部署。持有仓库写权限的人可以修改路由和远程脚本，因此 GitHub 账号也是信任边界。

# 在 iPhone 上使用老板工作台

支持 iOS 17 及以上。客户端用 SwiftUI 处理扫码、连接确认、网络错误和附件导出，内嵌的 WKWebView 打开现有老板工作台。设备须能通过 HTTPS 访问 Portal。手机不需要运行 Codex。

## 安装和连接

1. 在 iPhone 上安装 [TestFlight](https://testflight.apple.com/)，打开管理员发来的测试邀请，安装「老板工作台」。隔空投送可以传邀请链接。直接接收商店签名的 IPA 无法完成安装。
2. 在电脑上用 HTTPS 打开老板驾驶舱，点击「连接手机」。用 App 的「扫码连接」扫描二维码。相机不可用时，可直接输入登录地址，例如 `https://boss.example.org/boss/login`。
3. 核对完整域名和端口后点「连接」。在网页中使用自己的老板账号登录。二维码只含地址，不授予登录权限。
4. 上传附件时，在工作台内选择文件。点击任务交付中的「下载」后，在系统文件选择器内选择保存位置。保存到共享目录或云盘时，该副本由目标位置管理。
5. 更换工作台前，先在网页中退出账号。右上角「…」内的「更换工作台」会忘记地址及本机站点数据，不能撤销服务器端会话。连接失败或临时断网时先重试，无需清除连接。

## 连接边界

- 配置接受 ASCII 域名或标准 IPv4，可含有效端口。路径限根路径、`/boss/login` 和 `/boss/workbench`，允许末尾斜杠。拒绝账号、查询参数、片段和歧义地址，确认后统一进入 `/boss/login`。
- 每次新连接分配独立持久化 WebKit 数据存储。应用偏好只存入口和本地存储标识。登录、授权、会话到期和会话撤销沿用 Portal。禁止绕过系统证书验证，不向网页注入原生桥。
- 顶层页面只允许受信来源的老板登录、驾驶舱、工作台和微信指令确认页。附件读取复用既有授权会话，仅处理本站的项目原始文件和任务提交附件。下载不跟随重定向。临时副本在关闭保存界面、清除连接或下一次启动时清理。
- 进入后台时隐藏工作台画面。返回前台时，存活的页面由现有 H5 复验会话，加载失败时只重试页面 GET。不会自动重发输入。首版没有离线模型、后台保活或系统推送。
- 测试分发前要检查实际服务端的数据处理和隐私说明。仓库中的隐私清单仅声明客户端偏好存储的用途。

## 从源码构建

[工程定义](../mobile/ios/project.yml) 用 XcodeGen 生成。以下命令均在仓库根目录执行。需要 Swift 及 Python 3。macOS 的命令行工具可运行基础校验，模拟器编译和签名需完整 Xcode、对应 iOS SDK 及 XcodeGen。

```sh
bash mobile/ios/scripts/check.sh
bash mobile/ios/scripts/check.sh --simulator
```

基础校验编译执行 Foundation 入口和附件规则测试，解析全部 Swift 源码并验证配置及图标。在 macOS 上还用本机 WebKit SDK 对导航和下载委托进行类型检查。`--simulator` 会额外生成并编译模拟器应用，不签名也不上传。要在 Xcode 中调试，打开生成的 `mobile/ios/Harness.xcodeproj`，选择 Harness 和目标设备。真机调试需在 Xcode 选择可用的签名团队。

## TestFlight 构建和分发

使用具备权限的 Apple Developer 团队，在 App Store Connect 建立相同 Bundle ID 的应用记录。先在本机 Xcode 登录获授权的开发者账号，或从仓库外的安全配置注入 App Store Connect API 密钥。签名身份与证书按团队策略在钥匙串中配置。

| 环境变量 | 用途 |
| --- | --- |
| `MOBILE_TEAM_ID` | 必填，10 位团队标识 |
| `MOBILE_BUILD_NUMBER` | 必填，递增的正整数构建号 |
| `MOBILE_BUNDLE_ID` | 默认 `cc.winy.harness.boss`，可改成团队有权使用的标识 |
| `ASC_KEY_PATH`、`ASC_KEY_ID`、`ASC_ISSUER_ID` | 可选，使用团队 API 密钥时须同时提供，密钥路径为仓库外的绝对路径 |

归档和导出使用 Xcode 自动签名，可以访问苹果开发者服务以更新签名配置。不要把密钥文件、私钥内容或构建日志提交到仓库。

```sh
bash mobile/ios/scripts/release.sh archive
bash mobile/ios/scripts/release.sh export
```

产物位于 `mobile/ios/.build/<团队>/<Bundle ID>/<构建号>/`。归档为 `Harness.xcarchive`，本地导出为 `export/Harness.ipa`。上传动作直接从同一份归档提交，使用以下单独命令前须确认获准向 Apple 分发。

```sh
MOBILE_ALLOW_UPLOAD=YES bash mobile/ios/scripts/release.sh upload
```

上传成功后仍需等待 Apple 处理，完成出口合规说明，配置测试组和审核所需的隔离测试账号。外部测试首个构建需要审核。成功加入测试组后再分享邀请链接。每个构建最长可测试 90 天，详见 [Apple 的 TestFlight 说明](https://developer.apple.com/cn/help/app-store-connect/test-a-beta-version/testflight-overview/)。请预留审核时间，客户端复用现有网页，不能保证通过审核。

## 真机验收与撤回

在隔离账号和 HTTPS 测试站点完成以下检查。

- 取消扫码、拒绝相机权限、输错地址、扫描含查询参数的地址都不能直接打开登录页。合法地址必须先展示确认。
- 登录后验证对话发送和恢复、后台切回、断网后重连、登录过期、退出和重新登录。切换工作台后不能沿用旧站会话。
- 验证从「文件」上传、下载授权附件、取消导出和重复下载。跨站链接、下载重定向和未授权附件不得导出。
- 验证真实 TestFlight 安装、升级和构建号。若需撤回，在 App Store Connect 停止问题构建的测试，移除邀请，必要时在服务端撤销受影响会话。用户可继续通过 Safari 使用既有工作台。

## 自动编译

[移动端工作流](../.github/workflows/mobile.yml) 在 macOS 26 上生成工程、编译模拟器应用，并用真实设备 SDK 编译未签名的 Release 配置。该任务无开发者账号权限，成功后仍须在获授权的环境中按上述步骤归档和上传。

运行 `node mobile/e2e.mjs ios` 可另外执行端到端测试。需安装 Node 依赖、OpenSSL、XcodeGen、Xcode 26 和兼容的 iOS 模拟器运行时。脚本新建独立 iPhone 模拟器，仅向该设备导入临时测试 CA，用原生界面测试验证连接和清除，用宿主测试在应用实际的 WKWebView 中验证登录、项目和对话、收发、刷新和退出，完成后删除测试设备。测试不使用真实账号和签名证书。

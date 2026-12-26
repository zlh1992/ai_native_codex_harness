# 在 Android 上使用老板工作台

客户端适用于 Android 9（API 28）及以上。需要可访问工作台的 HTTPS 网络和支持现有 H5 的新版 Android System WebView。手机通过 WebView 打开老板端。扫码、域名确认、文件选择和保存由 Android 处理，任务继续在电脑上运行。

## 安装和连接

1. 从信任的管理员处取得已签名的 APK。先核对包名、签名证书和文件摘要。用系统安装器打开 APK，按设备和组织的安装策略确认。调试版包名带 `.debug`，只适合隔离测试。
2. 在电脑上通过 HTTPS 打开老板驾驶舱，点「连接手机」。在应用中点「扫描二维码」，仅在扫描时需要相机授权。也可以在输入框填写网址，如 `https://boss.example.org/boss/login`。
3. 对照电脑核实完整域名和端口，点「信任并连接」。从工作台网页使用自己的老板账号登录。二维码只包含网址。
4. 上传时在系统选择器中指定文件。点工作台或任务交付里的「下载」后，选择保存位置。保存到共享目录或云盘的副本由目标位置管理。如果下载中断，目标位置可能留下空文件或部分内容。
5. 暂时离线时检查网络、电脑及隧道，连接失败可点「重试」。页面加载异常时可用「更多 → 重新加载」，未发送的草稿可能丢失。
6. 更换地址前先在网页内退出登录，再用「更多 → 断开并更换地址」清除本机的地址、Cookie 和站点存储。仅清理手机无法撤销服务端会话。

## 连接边界

- 入口接受 HTTPS 下的 ASCII 域名或标准 IPv4，可指定端口。允许根路径、`/boss/login`、`/boss/workbench` 及末尾斜杠。拒绝带账号、查询参数、片段和歧义编码的地址，连接后统一进入 `/boss/login`。
- 顶层导航限已确认来源的老板登录页、工作台、驾驶舱和微信指令确认页。禁止明文流量、混合内容、跨站顶层跳转和文件协议。证书错误直接取消。应用未注入 JavaScript 原生接口。
- 系统偏好只存已确认的 HTTPS 来源。Cookie 由 WebView 管理。下载仅允许本站项目文件和任务交付附件，使用当前登录会话发起 HTTPS GET，禁止跟随重定向。应用不申请全盘存储权限。
- 启用系统安全窗口，限制截图及最近任务预览。切回前台时由现有 H5 复验会话和恢复任务。首版没有离线模型、后台保活或系统推送。

## 从源码构建

[Android 工程](../mobile/android/app/build.gradle) 使用 Java 17、Android Gradle Plugin 8.7.3、Gradle 8.9、Android SDK Platform 35。准备对应 JDK 和已获授权的 SDK，配置 `JAVA_HOME`、`ANDROID_HOME` 和 `PATH`。可以在 Android Studio 中打开 `mobile/android`，也可以从仓库根目录运行以下命令。项目使用外部 Gradle，未附带 Wrapper。

```sh
gradle -p mobile/android --no-daemon :app:testDebugUnitTest :app:assembleDebug :app:assembleRelease
bash mobile/android/scripts/check-qr.sh
```

首条命令执行入口、导航、下载和文件名规则单测，并构建两个 APK。二维码测试需要仓库 Node 依赖和 JDK，默认从 Gradle 缓存找到 ZXing Core 3.5.3，也可用 `ZXING_CORE_JAR` 指定已验证的同版本 JAR。它用网页模块生成二维码，再从四个旋转方向解码并检查老板入口。相机取景和实际连接仍需真机验证。

| 构建 | Gradle 默认输出 | 用途 |
| --- | --- | --- |
| debug | `mobile/android/app/build/outputs/apk/debug/app-debug.apk` | 本地调试签名，包名 `cc.winy.harness.boss.debug` |
| release | `mobile/android/app/build/outputs/apk/release/app-release-unsigned.apk` | 待外部签名，包名 `cc.winy.harness.boss` |

## 正式签名和验证

正式密钥由发布人员在仓库外保管。使用 Android Studio 的「Generate Signed Bundle / APK」选择 APK 和 release，也可将 SDK Build Tools 加入 PATH 后，使用以下命令。事先在本地配置密钥库路径 `ANDROID_KEYSTORE`、别名 `ANDROID_KEY_ALIAS` 和仓库外的输出目录 `OUT`。密码仅在工具交互提示时输入。

```sh
zipalign -f -p 4 mobile/android/app/build/outputs/apk/release/app-release-unsigned.apk "$OUT/aligned.apk"
apksigner sign --ks "$ANDROID_KEYSTORE" --ks-key-alias "$ANDROID_KEY_ALIAS" --out "$OUT/HarnessBoss.apk" "$OUT/aligned.apk"
apksigner verify --verbose --print-certs "$OUT/HarnessBoss.apk"
zipalign -c -v 4 "$OUT/HarnessBoss.apk"
shasum -a 256 "$OUT/HarnessBoss.apk"
```

升级时保持包名和签名密钥一致，递增 `versionCode`。如调试版使用不同的临时签名，覆盖安装可能失败。卸载应用会清除本机应用数据，请先保存需要的工作内容。发布前核对 [Android 应用签名说明](https://developer.android.com/studio/publish/app-signing) 和目标设备策略。

## 真机验收

使用隔离的测试工作台和测试账号。验证扫码和手输、拒绝相机后手输、核对域名、登录发消息、接收完整回复、横竖屏和键盘、切后台和断网返回、系统返回键、上传及下载、跨站跳转被拦截、登录退出和更换地址。下载样本需与服务端内容核对摘要。完成后退出测试账号并清理测试文件和本机连接。

## 模拟器端到端测试

在已安装 Node 依赖、OpenSSL、Android SDK 和 Gradle 的 Linux 环境启动全新的 API 35 手机模拟器，确保 adb 只连接这一个测试目标。运行 `node mobile/e2e.mjs android`。脚本为专用测试包生成临时 CA，建立 8443 端口映射，验证拒绝明文入口、连接确认、登录、选项目、收发、刷新与注销。结束时卸载专用包并移除映射。普通 debug 和 release 不带测试 CA。无需业务账号。

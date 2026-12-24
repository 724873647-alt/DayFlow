# DayFlow 个人版 · 在 Windows 上生成和更新

个人版 2.0.0，内部版本号 3。第一次做准备只需要电脑。手机上已经通过验收的「DayFlow 预览」可以继续用，不用卸载。**不打算现在安装个人版时，做到第一步即可。**

## 第一步　只检查环境

1. 用 GitHub Desktop 打开 DayFlow，选 feature/dayflow-v2，点 Fetch origin，如有 Pull origin 再点一下。遇到冲突先保留本地修改。
2. 打开 PowerShell，运行下面两行。

~~~powershell
Set-Location -LiteralPath 'D:\Projects\DayFlow'
npm.cmd run android:personal -- --check
~~~

看到「环境就绪」和签名状态即完成。首次出现「本机未找到签名」符合预期。检查无需手机、数据库、管理员权限或 AI，不会生成密钥或 APK。也可以双击项目里的 DayFlow-Android.cmd 查看结果，**直接按回车退出**。

如显示缺少工具，请先核对 Node.js 22 或更高版本。构建个人版还需要 JDK 17 或更高版本和 Android SDK。可使用电脑上已有的 Android Studio。在 SDK Manager 勾选 Android SDK Platform 35，再到 SDK Tools 显示详细版本，选择 Android SDK Build-Tools 35.0.0。无需下载模拟器。安装完重开 PowerShell 再检查。非默认安装位置可在当前窗口临时指定实际路径。先用资源管理器确认目录存在。

~~~powershell
$env:JAVA_HOME = 'C:\Program Files\Android\Android Studio\jbr'
$env:ANDROID_HOME = Join-Path $env:LOCALAPPDATA 'Android\Sdk'
npm.cmd run android:personal -- --check
~~~

仅在当前窗口指定路径后，请在同一窗口运行 npm.cmd run android:personal 进入下一步。

## 第二步　只在首次使用时生成签名

- **曾经有个人版**，但现在找不到签名，请先恢复原 signing 文件夹。不要输入 NEW。旧的「DayFlow 预览」与个人版有不同图标名称，单独使用过预览版无需找回它的临时签名。
- **从未生成过个人版**，在项目里双击 DayFlow-Android.cmd，输入 NEW 并按回车。按本地工具提示输入独立长密码并重复确认，输入时屏幕不会显示字符。签名时按提示再次输入同一密码。请使用密码管理器保管密码，勿粘贴到命令行参数、聊天或截图。
- 在资源管理器地址栏输入 %LOCALAPPDATA%\DayFlow\Personal。把整个 signing 文件夹备份到自己保管的加密离线介质，每次生成新版本后更新备份。里面的 personal.p12 与 identity.json 必须一起保存。保留上一次备份，密码单独保管。不要提交、分享或放在项目目录中。丢失密钥或忘记密码时，工具无法替你恢复签名。
- 如果已经看到「已找到本机签名资料」，输入 1。签名不匹配、同一版本内容变化、低版本或文件损坏时会停止。保留当前安装和备份，先核对版本与来源。

## 第三步　核验与安装

1. 确认窗口最后显示「核验通过」以及 APK 路径。也可以运行下列命令重新检查最近一次输出。它会用本机记录比对文件、签名指纹、应用标识、版本、权限和入口。若本机记录也被替换，请另用之前单独留存的指纹核对。

~~~powershell
npm.cmd run android:personal -- --verify
~~~

2. 安装包在 %LOCALAPPDATA%\DayFlow\Personal\packages\3。首次记录窗口里的签名证书 SHA-256。日后同一签名的证书指纹保持一致，安装包 SHA-256 会随内容变化。只把核验通过的 APK 用 USB 文件传输复制到自己的手机。不用 USB 调试。个人版不会从 GitHub 下载更新。
3. 在手机文件管理器打开 APK。首次选择安装，后续选择更新。如果出现签名冲突或要求卸载，停止操作并保留旧应用。安装后可收回文件管理器的安装权限。
4. 打开「DayFlow 个人版」，点「设备设置」核对版本。初次从预览版切换需重新连接和登录。仍需运行电脑服务，使用 [USB 预览或私网连接说明](DayFlow-Android-Preview.md)。USB 验收需要按该指南启用调试、运行验收服务，结束后按指南清理。验收库和自己的日常数据库相互独立。个人版不会自动复制旧预览版的本机设置、草稿、通知权限或登录状态。为避免两份提醒，只在一个应用开启摘要。

## 以后更新与一次性反馈

已连接的个人版在「更多 → 数据与同步」显示与当前电脑服务的版本对比。只有手机壳程序版本变化才需要更新 APK。网页内容更新仍由电脑服务提供。同步项目并重启相应电脑服务后，在原签名电脑双击 DayFlow-Android.cmd，输入 1，核验通过后按第三步操作。已生成的同版本会优先核验原文件。不要提前卸载，先保存编辑中的内容。过期或已退出的登录和 USB 临时口令需要重新登录。

不要求重测已通过的项目。下次真机联测一起反馈个人版显示的版本、与预览版能否并存，以及有下一版可用时能否覆盖更新、保留私网地址和设备偏好。真实 OPPO 覆盖更新必须有两版使用同一把个人密钥的 APK。不要用临时预览包代替。只反馈结果和错误提示，无需提供地址、密码或签名资料。

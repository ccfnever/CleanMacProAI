# 应用卸载：权限处理与结果提示

本次修复针对截图中的权限失败、GarageBand 被误判为系统应用，以及应用列表箭头不可点击的问题。

## 原因和行为

- 只读检查发现，Focusky、Microsoft Outlook、QQMusic 的应用目录由 root 持有，分别存在 1158、2751、48 个当前用户不可写的目录。旧流程直接使用普通用户权限永久删除，没有管理员授权分支。
- 旧流程把所有 `com.apple.*` 都标记为不可卸载。现在按 `/System` 路径、macOS 的 SF_RESTRICTED 保护标记和本应用身份判断；GarageBand 等可独立安装的 Apple 应用可以选择卸载。受保护应用禁用选择并标注原因，依然允许展开查看。
- 列表箭头改为原生按钮，和应用名称使用同一个展开函数，支持点击、Enter、空格及 `aria-expanded`。
- 删除前检查目录写入权限和 ACL。需要额外权限的 `/Applications` 顶层应用，使用 macOS 系统管理员授权，运行一次性卸载子进程。系统密码不进入前端、IPC 或配置。GUI 本身及关联文件清理不提权，不安装后台服务。
- 子进程在 Tauri 初始化之前处理专用参数，并再次校验路径范围、设备号、inode、受保护路径和完整目录树。只允许单个 `/Applications/*.app`，拒绝符号链接祖先、系统目录、当前执行应用和替换过的目标。目录内的符号链接不会跟随，其他挂载卷拒绝删除。
- 取消授权会停止本批后续卸载。未完成应用保留勾选，重新尝试仍需确认永久删除。系统保护、文件锁定和 macOS 隐私限制仍可能阻止操作，界面提供中文说明与 Finder 入口。
- 卸载结果显示简短汇总和可折叠的逐项说明，不把原始英文错误、内部错误码或堆栈显示给用户。成功移除本体但关联文件失败时，也保留关联文件说明与路径。

管理员授权流程参考 [AppleScript Commands Reference](https://developer.apple.com/library/archive/documentation/AppleScript/Conceptual/AppleScriptLangGuide/reference/ASLR_cmds.html)。

## 验证

- TypeScript 类型检查、ESLint、Vite 生产构建、Rust clippy。
- `node scripts/test-all.mjs`：10 组前端回归，包括错误分类、不泄露诊断信息、同 Bundle ID 不同路径应用、确认边界与磁盘状态刷新。
- `node scripts/check-uninstaller-ui.mjs`：Playwright 使用原生 IPC 模拟，覆盖鼠标/键盘展开、Apple 应用可选、保护应用禁选、全选排除保护项、部分成功、易读提示、Finder 入口、重试确认、取消停止后续卸载、成功及紧凑窗口布局。截图 `result-preview.png`、`cancel-preview.png` 为模拟数据。
- Rust 授权专项：系统 AppleScript 编译、真实 AppleScript 取消错误处理、命令参数转义、防止伪成功、路径范围限制。
- `cargo test authorized_worker_disposable_fixture -- --ignored --nocapture`：在 `/Applications` 创建并删除测试专用 `.app`，调用与授权子进程相同的删除函数，验证设备/inode 传递、目标替换拒绝、非管理员入口拒绝、嵌套符号链接不影响外部文件。测试已通过，测试文件已清除。
- 本次没有卸载用户安装的应用，也没有输入或代填系统密码。真实系统认证界面由 macOS 在用户确认卸载需要额外权限的应用时显示；自动验证覆盖脚本和删除执行路径，没有完成一次人工输入密码的端到端卸载。

最终结果：Rust 常规测试 81 通过、3 忽略（包含上面单独运行通过的临时应用测试）；10 组前端回归通过；卸载 UI 与五模块 AI 回归通过；类型检查、ESLint、clippy、生产构建通过。打包后的真实可执行文件以专用子进程参数启动时，在未授权状态下以退出码 1 拒绝执行，返回“需要系统管理员授权”，不会初始化 GUI。

新版产物：`src-tauri/target/release/bundle/macos/CleanMacProAI.app`。需退出旧进程后启动新版。


## 分类与全选更新（2026-11-20）

- 应用管理不再挂载 AI 分析面板、标签或队列，不受模型是否启用影响。
- 原“未使用”误用文件数量与大小判定，现为“未使用（90 天）”：仅包括有有效打开时间且超过 90 天未打开的应用。已检查但没有打开时间的条目独立归入“暂无打开记录”；未检查、检查失败的条目不冒充未使用。打开时间来源为 macOS Spotlight，缺失记录不能证明未使用。
- 原“残留项”实际指安装中应用的关联数据，改名“含关联数据”。移除仅凭 helper/virtual 字符串推断的“可疑项”。供应商按明确的 Bundle ID 前缀归类；App Store 按包内收据、平台按 Info.plist 声明归类，未知分类不回退显示全部。
- 侧栏每个分类独立筛选，搜索条件与分类取交集；计数随详情扫描更新。全选复选框仅操作当前筛选结果里的可卸载应用，有半选和取消全选状态，受保护项目排除。其他分类中已经选中的应用保持选择，可从“已选中”统一查看。
- 新增 `scripts/check-app-filters.mjs`，覆盖最近使用/90 天未使用/未知记录、分类与搜索交集、AI 完全停用、全选/取消/半选/保护/空结果；现有卸载流程回归通过。Rust 增加包内收据与平台声明测试，确认不使用名称或 Apple 前缀猜测来源。

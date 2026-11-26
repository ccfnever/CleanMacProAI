# 开发项目清理

侧栏「开发项目」按项目展示可重新安装的依赖与构建缓存。默认扫描当前用户目录，可增加位置、排除位置；扫描位置和排除设置保存在本机。扫描结果与删除授权只保存在当前应用进程，不跨重启复用。

## 使用与界面

1. 点击「扫描开发项目」，扫描时可停止或切换页面。取消保留已完成项目，不完整项目不能勾选。
2. 项目按父目录分组，可折叠目录，再展开项目查看依赖/缓存。仅显示严格大于 50 MB（50 × 1024 × 1024 字节）的目录项，小项不进入清理选择；空项目隐藏。点击项目列表头的放大镜展开名称/路径搜索，点击占用或修改时间表头排序。修改时间不是运行/使用时间；无法完整统计时显示未知。
3. 默认全部不选。项目复选框选择其可处理目录，展开后可逐项调整。「全选」只作用于当前搜索结果及所选时间范围，不改变范围外的选择；底栏提示隐藏选择。
4. 清理前只出现一次永久删除确认，列出完整路径。没有删除方式选择或额外确认复选框。
5. 完成后显示逐项成功、跳过和失败，刷新磁盘信息。失败项失去旧授权，需要重新扫描。

浏览器预览使用七类示例项目，任何清理确认都不会访问或删除本机内容。Finder 和文件夹选择仅在桌面版可用。

## 识别规则

| 生态 / 工具 | 可清理的项目内目录 | 识别依据与约定 |
| --- | --- | --- |
| JavaScript / TypeScript | `node_modules` | 根目录存在 `package.json`；包内源码、测试证书、样例数据库属于依赖内容 |
| Next.js | `.next/cache` | `package.json` 的 dependencies/devDependencies 包含 `next` |
| Python | 嵌套 `__pycache__` | Python 清单 + 仅包含 `.pyc` / `.pyo` 字节码；完整环境仍在独立只读列表 |
| Rust / Cargo | `target` | `Cargo.toml` + `.rustc_info.json`、`CACHEDIR.TAG` 或 debug/release 下的 `.fingerprint`；允许 build script 生成的 Rust/C/C++ 代码 |
| Java / Kotlin / Maven | `target` | `pom.xml` + `maven-status`、`maven-archiver`、`classes`、`test-classes`、`generated-sources` 或 `generated-test-sources` |
| Java / Kotlin / Android / Gradle | `build` | `build.gradle(.kts)` 或 `settings.gradle(.kts)` + `classes`、`intermediates`、`outputs`、`generated`、`kotlin`、`reports`、`libs`、`resources` 或 `test-results` |
| Gradle 项目缓存 | `.gradle` | 上述 Gradle 配置 + `buildOutputCleanup/cache.properties`、`configuration-cache` 或数字版本目录；不处理全局 Gradle 缓存 |
| .NET | `obj`、`bin` | `.csproj/.fsproj/.vbproj`；obj 需 `project.assets.json`、`.FileListAbsolute.txt` 或 `.nuget.g.props`，bin 需 `.deps.json` 或 `.runtimeconfig.json`（最多向下 4 层） |
| Swift / SwiftPM | `.build` | `Package.swift` + `workspace-state.json`、`build.db`、`debug.yaml` 或 `release.yaml`；Git 仓库边界保护仍生效 |
| Dart / Flutter 工具缓存 | `.dart_tool` | `pubspec.yaml` + 固定的工具专用目录；不要求 package_config.json 仍然存在 |
| Flutter 构建产物 | `build` | 解析 `pubspec.yaml`，确认 `dependencies.flutter.sdk: flutter`；覆盖 Android、iOS、macOS、Windows、Linux、Web 等平台产物，不再限制为两个 Android 子目录 |
| Dart build_runner | `build` | `pubspec.yaml` 声明 `build_runner` 依赖 + `build/packages` 或 `build/generated`；不把任意 Dart 项目的同名目录视作产物 |

**统一判断：先确认所属工具和标准输出目录，再检查删除边界。** 已识别产物目录内的生成源码、复制的配置/锁文件、证书、数据库、符号文件等不再仅因扩展名被判为用户源码。用户选择整个输出目录时，这些内容以及其中的手工修改都会删除，确认框明确提示。项目目录外、源码目录内的同类文件不进入删除目标，项目清单、锁文件、源码和单独保存的发布归档保留。

大于 50 MB 但缺少上述识别依据的候选目录仍展示占用并锁定。同根多语言项目合并展示；同一路径被多个工具识别时，优先使用已验证的规则，避免被另一条未验证规则遮挡。真实嵌套项目分别展示；依赖/生成目录内不继续发现子项目。不猜测自定义输出目录。

Git 跟踪文件、无法读取的 Git 状态以及候选目录内的 `.git/.hg/.svn` 元数据仍阻止删除。这也意味着包含嵌套 Git checkout 的 SwiftPM `.build` 仍需手动处理。目标或祖先是符号链接、云端占位文件、权限失败、跨挂载卷、排除目录、目录身份/内容发生变化时仍拒绝清理。扫描与删除前复核复用同一套规则。

官方依据（2026-11-10 核对）：[npm 安装目录](https://docs.npmjs.com/cli/v11/configuring-npm/folders/)、[Next.js 缓存](https://nextjs.org/docs/app/guides/ci-build-caching)、[Python 字节码](https://docs.python.org/3/tutorial/modules.html#compiled-python-files)、[Cargo 构建缓存](https://doc.rust-lang.org/cargo/reference/build-cache.html)、[Maven 目录规范](https://maven.apache.org/guides/introduction/introduction-to-the-standard-directory-layout.html)、[Gradle 目录规范](https://docs.gradle.org/current/userguide/directory_layout.html)、[dotnet clean](https://learn.microsoft.com/en-us/dotnet/core/tools/dotnet-clean)、[SwiftPM 目录实现](https://github.com/swiftlang/swift-package-manager/blob/main/Sources/Workspace/Workspace%2BConfiguration.swift)、[Dart 工具生成文件](https://dart.dev/tools/pub/private-files)、[Flutter clean](https://docs.flutter.dev/reference/flutter-cli)。工具文档定义目录用途；上表的识别标记和保护边界是本产品的实现策略。

默认不进入系统/应用数据、Library、应用包、编辑器扩展目录、包管理器共享仓库、废纸篓、符号链接、云端占位内容。不会触发云端文件下载，也不会执行项目脚本、安装依赖或运行构建。共享 SDK、Go/PHP vendor、通用 dist、Docker 数据不在此功能范围。

## Python 虚拟环境

独立的「Python 虚拟环境」标签页展示整个环境的名称、路径、类型、占用和文件系统创建时间（不可用时显示“无法获取”）。支持搜索、占用/创建时间排序和 Finder 定位。此标签页是完整环境清单，不提供安装包级别的扫描、勾选或删除，项目清理列表也不再重复展示虚拟环境。

通过 `pyvenv.cfg` 识别任意名称的 venv/virtualenv，通过 `conda-meta/history` 识别 Conda。发现环境边界后停止发现内部项目，`site-packages`、`dist-packages` 不会当作源码项目。占用仍需遍历文件元数据求和，但不读取包文件内容、不分析安装包、不运行 Python。没有标记的目录不会猜测为环境。

默认用户目录扫描覆盖项目内环境，以及常见 Pipenv、Poetry、Hatch 环境目录；只对这些固定环境容器开放只读清单扫描，不扩大系统清理授权。额外位置仍遵循用户选定范围和排除项。Conda 基础环境统计排除 `envs` 和共享 `pkgs`，子环境独立统计，避免重复计入。

环境列表同样只显示大于 50 MB 的完整统计结果。遇到权限、云端占位、排除位置或取消时，不将部分大小当作总占用；原因进入扫描提示。目录复制/迁移会影响文件系统创建时间，不用修改时间替代。

## 后端边界

- `start_project_scan(roots, exclusions)`：验证绝对路径（或展开 `~`），合并重叠扫描根；返回任务 ID，后台扫描。
- `get_project_scan(taskId)`：增量快照，含状态、当前目录、项目、虚拟环境清单（`environments`）、候选项、时间、占用、保护原因和跳过记录。跳过记录最多返回 200 条，同时保留总数。
- `cancel_project_scan(taskId)`：协作取消，完整结果保留。
- `clean_project_items(taskId, itemIds, permanentConfirmed)`：只接受本次扫描授权 ID；拒绝路径注入、旧任务、重复提交、扫描中清理和未确认请求。

扫描记录目标 inode/device 和目录树指纹。删除前重新核对生成标记、Git 状态、路径边界、目标身份、内容指纹与版本控制边界；任何变化要求重新扫描。内部符号链接只删除链接本身，不跟随到外部。逐项授权在处理开始即消费；同一批重复 ID 去重。

占用使用本地已分配块，并对单个目录中的硬链接去重。不同候选间的共享文件、APFS 克隆、快照可能使实际释放空间低于估算；不会把扫描大小称为实际释放量。

## 验证

```sh
cargo test --manifest-path src-tauri/Cargo.toml
npm run typecheck
npm run build
node scripts/test-all.mjs
```

可选浏览器回归（需可加载 `playwright` 且已安装 Chrome）：

```sh
APP_URL=http://127.0.0.1:4180/ node scripts/check-developer-ui.mjs
```

`AXE_MODULE` 可指定 `@axe-core/playwright` 的模块入口，启用页面 WCAG A/AA 检查。截图写入系统临时目录下的 `cleanmac-developer-qa`。

Rust 测试仅创建临时夹具，覆盖生态识别、源码/清单/锁内容保留、错误生成标记、Git 保护、扫描后变化、嵌套项目、取消、排除、链接与共享文件、授权边界。前端回归覆盖组合筛选、部分选择、设置持久化、演示隔离、取消与清理结果刷新失败。不会对用户的真实项目执行删除测试。

新增回归覆盖严格 50 MB 边界、低于阈值授权移除、自定义环境名称、环境内假项目不被发现、Conda 子环境去重、创建时间、目录分组折叠和环境标签页。

## 排序与清理反馈

- 项目提供占用从大到小/从小到大、源码修改时间从旧到新/从新到旧四种排序，也可以点击列表的时间或占用表头切换方向。目录按合计占用或目录中最近修改时间排序，项目在目录内按同一方向排序。时间未知始终排在末尾。
- 虚拟环境也支持占用和创建时间双向排序，未知创建时间置后。
- 源码修改时间显示相对时间标签与完整日期，超过 90 天使用强调色；悬停可查看精确时间。
- 确认清理后显示文件夹动画与不定进度条，阶段由真实删除和刷新操作驱动，不显示估算百分比。动画至少展示 700 毫秒避免闪烁，重复操作被阻止；系统“减少动态效果”开启时改用静态提示。演示模式同样可体验动画但不删除文件。
- 完成后保留逐项处理报告，不再显示额外的“已刷新项目列表和磁盘容量”提示；失败仍显示错误。动画在成功、部分完成或失败后均关闭。

## 实机只读检测

下面的诊断测试直接调用生产扫描器，不调用清理接口。普通测试会跳过它；必须显式指定扫描范围与报告路径。报告包含本机项目路径，应仅保存在本机。

```sh
CLEANMAC_SCAN_ROOT="$HOME" CLEANMAC_SCAN_REPORT=/tmp/cleanmac-developer-scan.json \
  cargo test --manifest-path src-tauri/Cargo.toml readonly_scan_report -- --ignored --nocapture
```

新增回归覆盖各工具产物中的生成源码/复制资源/调试符号、Flutter 多目标清理、删除前 Flutter 配置变化、纯 Dart 同名目录、同根多工具规则去重，并逐个校验产物目录外的源码、配置、锁文件及归档内容不变。

### 2026-11-10 实机核对结果

对当前用户目录调用生产扫描器进行修改前后两轮只读检测（沿用默认排除项与 50 MB 展示阈值），两次均发现 120 个项目、137 个目录项，未报告读取异常。锁定项从 39 项降到 5 项：修正 28 项 Dart/Flutter、2 项 Rust（其中 1 项同根 Python/Rust）、1 项 Maven、3 项 Swift 的误拦截，共 34 项，目录占用估算约 19.61 GiB；没有删除真实文件，也不代表已释放空间。

剩余 5 项逐一核对：3 个 `node_modules` 含 Git 跟踪文件，1 个 SwiftPM `.build` 含嵌套 Git checkout，1 个为扫描器正在使用的自身 Rust 构建目录。这些属于现有边界保护，保留锁定。最终代码另行复查真实 Flutter 项目，`.dart_tool`（118.7 MiB）和 `build`（982.3 MiB）均可选。

原始报告保存在本机 `/tmp/cleanmac-developer-before.json`、`/tmp/cleanmac-developer-after.json`、`/tmp/cleanmac-flutter-final.json`，未将个人目录清单写入仓库。验证通过：68 项 Rust 测试（实机诊断默认忽略、另行执行）、7 组前端回归、Vue 类型检查、修改组件 ESLint、生产构建与 diff 空白检查。

检索记录：opencli 在当前环境不可用；改为直接读取 Flutter、Dart、Cargo、Maven、Gradle、Microsoft .NET、npm、Next.js、Python 官方文档及 SwiftPM 官方源码。各站关键词搜索均为 0 次；对应链接见上方规则依据。

## 紧凑列表交互（2026-11-10）

- 移除「让旧项目轻装待命」介绍区，将扫描位置、重新扫描/停止扫描放到结果类型切换旁的紧凑操作区；首次打开同样可直接启动扫描。
- 移除项目筛选整行、技术类型/修改时间/排序下拉框，以及「项目列表 / 已忽略」标签、忽略/恢复操作。旧版忽略存储在初始化时清除，历史忽略项目重新参与展示与选择；用户配置的扫描排除位置仍然保留。
- 全选旁提供「全部 / 1 年以前 / 半年以前 / 3 个月以前」分段按钮，对应最近源码修改严格超过 365 / 180 / 90 天。点击后立即全选当前搜索结果中匹配的可清理项目，不过滤列表；重复点击保持选中，保留范围外已有选择。全选复选框可取消当前范围的选择。未知日期不进入限时范围，受保护和统计未完成项目不参与批量选择。旁边显示实际可选项目数。
- 搜索在项目列表头默认只显示放大镜，点击展开并聚焦输入框。关闭按钮或 Escape 清空搜索并恢复图标焦点；窄窗口也保持搜索和排序可用。搜索隐藏的已选项目仍计入底栏并明确提示。
- Python 环境仍保持独立入口和只读清单。清理仍需要一次永久删除确认。

验证覆盖时间边界、未知日期、不完整/受保护项目、部分勾选、范围外选择保留、搜索隐藏选择、旧忽略记录迁移、三个窗口宽度及可访问性检查。

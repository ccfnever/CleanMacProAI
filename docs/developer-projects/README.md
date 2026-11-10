# 开发项目清理

侧栏「开发项目」按项目展示可重新安装的依赖与构建缓存。默认扫描当前用户目录，可增加位置、排除位置；设置和忽略列表保存在本机。扫描结果与删除授权只保存在当前应用进程，不跨重启复用。

## 使用与界面

1. 点击「扫描开发项目」，扫描时可停止或切换页面。取消保留已完成项目，不完整项目不能勾选。
2. 项目按父目录分组，可折叠目录，再展开项目查看依赖/缓存。仅显示严格大于 50 MB（50 × 1024 × 1024 字节）的目录项，小项不进入清理选择；空项目隐藏。按名称/路径、技术类型、最近源码修改时间筛选，按占用或修改时间排序。修改时间不是运行/使用时间；无法完整统计时显示未知。
3. 默认全部不选。项目复选框选择其可处理目录，展开后可逐项调整。「选择当前结果」不改变隐藏结果的选择；底栏提示隐藏选择。
4. 清理前只出现一次永久删除确认，列出完整路径。没有删除方式选择或额外确认复选框。
5. 完成后显示逐项成功、跳过和失败，刷新磁盘信息。失败项失去旧授权，需要重新扫描。

浏览器预览使用七类示例项目，任何清理确认都不会访问或删除本机内容。Finder 和文件夹选择仅在桌面版可用。

## 识别规则

| 生态 | 候选目录 | 标记 |
| --- | --- | --- |
| Node.js | node_modules | package.json |
| Next.js | .next/cache | package.json 的 dependencies/devDependencies 包含 next |
| Python | 嵌套 __pycache__ | Python 清单；字节码目录只允许 pyc/pyo；完整虚拟环境单独展示 |
| Rust | target | Cargo.toml + CACHEDIR.TAG 或 .rustc_info.json/debug |
| Maven | target | pom.xml + maven-status 或 maven-archiver |
| Gradle | build、.gradle | 构建配置 + classes/tmp 或 buildOutputCleanup/cache.properties |
| .NET | obj、bin | csproj/fsproj/vbproj + project.assets.json 或 deps.json |
| SwiftPM | .build | Package.swift + workspace-state.json |
| Dart/Flutter | .dart_tool、build | pubspec.yaml + package_config.json 或 Flutter 生成结构 |

大于 50 MB 但没有可靠标记的候选目录会展示占用并锁定。不同语言在同一根目录合并；嵌套项目独立展示，不把依赖包识别为项目。不识别自定义构建输出位置。

保护采用保守规则：Git 跟踪文件、Git 状态读取失败、源码扩展名（构建缓存内）、环境配置、证书、数据库、Git 元数据、发布归档、dSYM 都会阻止整个候选目录的删除。依赖目录允许第三方源文件，但其中的手工修改不会被保留，因此确认框明确提示。含有这些保护内容的合法依赖/构建目录也可能被锁定，需用户自行处理，不能绕过锁定。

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

扫描记录目标 inode/device 和目录树指纹。删除前重新核对生成标记、Git 状态、路径边界、目标身份、内容指纹与敏感文件；任何变化要求重新扫描。内部符号链接只删除链接本身，不跟随到外部。逐项授权在处理开始即消费；同一批重复 ID 去重。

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

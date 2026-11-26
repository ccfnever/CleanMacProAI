//! Project-local cleanup. Only IDs issued by this scanner authorize deletion.
//! Discovery never follows links, runs project code, or reads cloud placeholders.
use super::{
    deletion,
    path_safety::{self, FileIdentity},
};
use crate::models::DeletionMode;
use serde::Serialize;
use std::{
    collections::{HashMap, HashSet},
    fs,
    hash::{Hash, Hasher},
    path::{Path, PathBuf},
    process::Command,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::UNIX_EPOCH,
};
use walkdir::WalkDir;

#[derive(Clone, Serialize, Default)]
pub struct ProjectScan {
    pub task_id: String,
    pub status: String,
    pub current_path: String,
    pub projects: Vec<DevProject>,
    pub environments: Vec<PythonEnvironment>,
    pub warnings: Vec<String>,
    pub skipped_count: u64,
}
pub const MIN_DISPLAY_BYTES: u64 = 50 * 1024 * 1024;
#[derive(Clone, Serialize)]
pub struct PythonEnvironment {
    pub path: String,
    pub name: String,
    pub kind: String,
    pub bytes: u64,
    pub created_at: Option<u64>,
}
fn managed_environment_roots(home: &Path) -> Vec<PathBuf> {
    [
        ".local/share/virtualenvs",
        "Library/Caches/pypoetry/virtualenvs",
        ".cache/pypoetry/virtualenvs",
        "Library/Application Support/hatch/env/virtual",
    ]
    .into_iter()
    .map(|p| home.join(p))
    .collect()
}
fn is_managed_environment_path(path: &Path) -> bool {
    dirs::home_dir().is_some_and(|home| {
        managed_environment_roots(&home)
            .iter()
            .any(|p| path.starts_with(p))
    })
}
fn environment_kind(root: &Path) -> Option<&'static str> {
    if regular(&root.join("pyvenv.cfg")) {
        Some("venv / virtualenv")
    } else if regular(&root.join("conda-meta/history")) {
        Some("Conda")
    } else {
        None
    }
}
// Metadata-only accounting: no package identification, file contents or imports.
fn measure_environment(
    root: &Path,
    kind: &str,
    cancel: &AtomicBool,
    exclusions: &[PathBuf],
) -> Result<PythonEnvironment, String> {
    path_safety::existing_path(root)?;
    let metadata = fs::symlink_metadata(root).map_err(|e| e.to_string())?;
    let mut bytes = 0;
    let mut seen = HashSet::new();
    let mut walker = WalkDir::new(root).follow_links(false).into_iter();
    while let Some(entry) = walker.next() {
        cancelled(cancel)?;
        let entry = entry.map_err(|e| e.to_string())?;
        if entry.depth() == 1
            && kind == "Conda"
            && matches!(entry.file_name().to_str(), Some("envs" | "pkgs"))
        {
            if entry.file_type().is_dir() {
                walker.skip_current_dir();
            }
            continue;
        }
        if exclusions.iter().any(|p| entry.path().starts_with(p)) {
            return Err("环境包含排除位置，无法完整统计".into());
        }
        let m = fs::symlink_metadata(entry.path()).map_err(|e| e.to_string())?;
        if placeholder(&m) {
            return Err("环境包含云端占位内容，未读取或下载".into());
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            if !m.is_symlink() && m.dev() != metadata.dev() {
                return Err("环境包含其他挂载卷".into());
            }
            if !m.is_dir() && seen.insert((m.dev(), m.ino())) {
                bytes += m.blocks() * 512;
            }
        }
        #[cfg(not(unix))]
        if !m.is_dir() {
            bytes += m.len();
        }
    }
    Ok(PythonEnvironment {
        path: root.to_string_lossy().into(),
        name: root
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into(),
        kind: kind.into(),
        bytes,
        created_at: metadata
            .created()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|t| t.as_secs()),
    })
}
fn retain_large_items(project: &mut DevProject, auth: &mut HashMap<String, Authorization>) {
    project.items.retain(|i| i.bytes > MIN_DISPLAY_BYTES);
    auth.retain(|id, _| project.items.iter().any(|i| &i.id == id));
}
#[derive(Clone, Serialize)]
pub struct DevProject {
    pub id: String,
    pub name: String,
    pub path: String,
    pub ecosystems: Vec<String>,
    pub modified_at: Option<u64>,
    pub complete: bool,
    pub items: Vec<DevItem>,
    pub restore_hint: String,
}
#[derive(Clone, Serialize)]
pub struct DevItem {
    pub id: String,
    pub path: String,
    pub label: String,
    pub kind: String,
    pub bytes: u64,
    pub selectable: bool,
    pub reason: Option<String>,
    pub evidence: String,
}
#[derive(Clone)]
struct Authorization {
    project: PathBuf,
    target: PathBuf,
    identity: FileIdentity,
    fingerprint: u64,
    rule: Candidate,
}
struct Job {
    scan: ProjectScan,
    cancel: Arc<AtomicBool>,
    authorized: HashMap<String, Authorization>,
    cleaning: bool,
}
#[derive(Default)]
pub struct DeveloperState {
    job: Arc<Mutex<Option<Job>>>,
    sequence: AtomicU64,
}
#[derive(Clone)]
struct Candidate {
    relative: PathBuf,
    dependency: bool,
    proven: bool,
    evidence: String,
}
fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}
fn cancelled(cancel: &AtomicBool) -> Result<(), String> {
    if cancel.load(Ordering::Relaxed) {
        Err("扫描已停止".into())
    } else {
        Ok(())
    }
}
fn regular(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|m| m.is_file() && !placeholder(&m))
}
fn placeholder(m: &fs::Metadata) -> bool {
    #[cfg(target_os = "macos")]
    {
        use std::os::macos::fs::MetadataExt;
        m.st_flags() & 0x40000000 != 0
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = m;
        false
    }
}
fn read_small(path: &Path) -> Option<String> {
    if !regular(path) || fs::symlink_metadata(path).ok()?.len() > 2_000_000 {
        return None;
    }
    fs::read_to_string(path).ok()
}
fn names(path: &Path) -> Vec<String> {
    if fs::symlink_metadata(path).map_or(true, |m| !m.is_dir() || placeholder(&m)) {
        return vec![];
    }
    fs::read_dir(path)
        .into_iter()
        .flatten()
        .filter_map(Result::ok)
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .collect()
}
fn ecosystems(root: &Path) -> Vec<String> {
    let mut result = vec![];
    let has = |s: &str| regular(&root.join(s));
    if has("package.json") {
        result.push("Node.js".into());
    }
    if [
        "pyproject.toml",
        "requirements.txt",
        "Pipfile",
        "setup.py",
        "setup.cfg",
    ]
    .iter()
    .any(|s| has(s))
    {
        result.push("Python".into());
    }
    if has("Cargo.toml") {
        result.push("Rust".into());
    }
    if [
        "pom.xml",
        "build.gradle",
        "build.gradle.kts",
        "settings.gradle",
        "settings.gradle.kts",
    ]
    .iter()
    .any(|s| has(s))
    {
        result.push("Java / Kotlin".into());
    }
    if names(root).iter().any(|s| {
        ["csproj", "fsproj", "vbproj"]
            .iter()
            .any(|ext| s.ends_with(&format!(".{ext}")))
            && regular(&root.join(s))
    }) {
        result.push(".NET".into());
    }
    if has("Package.swift") {
        result.push("Swift".into());
    }
    if has("pubspec.yaml") {
        result.push("Dart / Flutter".into());
    }
    result
}
// Recognition is based on the owning tool and its output layout, not file extensions.
fn local_dir(path: &Path) -> bool {
    path_safety::existing_path(path).is_ok()
        && fs::symlink_metadata(path).is_ok_and(|m| m.is_dir() && !placeholder(&m))
}
fn local_file(path: &Path) -> bool {
    path_safety::existing_path(path).is_ok() && regular(path)
}
fn any_output_dir(root: &Path, paths: &[&str]) -> bool {
    paths.iter().any(|p| local_dir(&root.join(p)))
}
fn dart_manifest(root: &Path) -> Option<serde_yaml::Value> {
    read_small(&root.join("pubspec.yaml")).and_then(|s| serde_yaml::from_str(&s).ok())
}
fn flutter_project(root: &Path) -> bool {
    dart_manifest(root)
        .is_some_and(|v| v["dependencies"]["flutter"]["sdk"].as_str() == Some("flutter"))
}
fn candidates(root: &Path) -> Vec<Candidate> {
    let eco = ecosystems(root);
    let has = |s: &str| eco.iter().any(|e| e == s);
    let mut result = vec![];
    let mut add = |relative: &str, dependency: bool, proven: bool, evidence: &str| {
        if fs::symlink_metadata(root.join(relative)).is_ok() {
            result.push(Candidate {
                relative: relative.into(),
                dependency,
                proven,
                evidence: evidence.into(),
            });
        }
    };
    if has("Node.js") {
        add(
            "node_modules",
            true,
            true,
            "package.json + 项目 node_modules",
        );
        let next = read_small(&root.join("package.json"))
            .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
            .is_some_and(|v| {
                ["dependencies", "devDependencies"]
                    .iter()
                    .any(|k| v.get(k).and_then(|d| d.get("next")).is_some())
            });
        if next {
            add(
                ".next/cache",
                false,
                true,
                "package.json 中的 next 依赖 + .next/cache",
            );
        }
    }
    if has("Rust") {
        add(
            "target",
            false,
            local_file(&root.join("target/.rustc_info.json"))
                || local_file(&root.join("target/CACHEDIR.TAG"))
                || any_output_dir(
                    root,
                    &["target/debug/.fingerprint", "target/release/.fingerprint"],
                ),
            "Cargo.toml + Cargo 缓存标记/编译结构",
        );
    }
    if local_file(&root.join("pom.xml")) {
        add(
            "target",
            false,
            any_output_dir(
                root,
                &[
                    "target/maven-status",
                    "target/maven-archiver",
                    "target/classes",
                    "target/test-classes",
                    "target/generated-sources",
                    "target/generated-test-sources",
                ],
            ),
            "pom.xml + Maven 生成结构",
        );
    }
    if [
        "build.gradle",
        "build.gradle.kts",
        "settings.gradle",
        "settings.gradle.kts",
    ]
    .iter()
    .any(|p| local_file(&root.join(p)))
    {
        add(
            "build",
            false,
            any_output_dir(
                root,
                &[
                    "build/classes",
                    "build/intermediates",
                    "build/outputs",
                    "build/generated",
                    "build/kotlin",
                    "build/reports",
                    "build/libs",
                    "build/resources",
                    "build/test-results",
                ],
            ),
            "Gradle 配置 + JVM/Android 构建产物结构",
        );
        add(
            ".gradle",
            false,
            local_file(&root.join(".gradle/buildOutputCleanup/cache.properties"))
                || local_dir(&root.join(".gradle/configuration-cache"))
                || names(&root.join(".gradle")).iter().any(|n| {
                    n.split('.').count() >= 2
                        && n.split('.')
                            .all(|s| !s.is_empty() && s.chars().all(|c| c.is_ascii_digit()))
                        && local_dir(&root.join(".gradle").join(n))
                }),
            "Gradle 配置 + 项目缓存/版本目录",
        );
    }
    if has(".NET") {
        add(
            "obj",
            false,
            local_file(&root.join("obj/project.assets.json"))
                || has_file_suffix(&root.join("obj"), ".FileListAbsolute.txt")
                || has_file_suffix(&root.join("obj"), ".nuget.g.props"),
            ".NET 项目 + NuGet/MSBuild 生成标记",
        );
        add(
            "bin",
            false,
            has_file_suffix(&root.join("bin"), ".deps.json")
                || has_file_suffix(&root.join("bin"), ".runtimeconfig.json"),
            ".NET 项目 + deps.json/runtimeconfig.json 构建标记",
        );
    }
    if has("Swift") {
        add(
            ".build",
            false,
            local_file(&root.join(".build/workspace-state.json"))
                || local_file(&root.join(".build/build.db"))
                || local_file(&root.join(".build/debug.yaml"))
                || local_file(&root.join(".build/release.yaml")),
            "Package.swift + SwiftPM 工作区/构建记录",
        );
    }
    if has("Dart / Flutter") {
        add(
            ".dart_tool",
            false,
            true,
            "pubspec.yaml + Dart 工具专用目录 .dart_tool",
        );
        add(
            "build",
            false,
            flutter_project(root)
                || dart_manifest(root).is_some_and(|v| {
                    ["dependencies", "dev_dependencies"]
                        .iter()
                        .any(|k| !v[k]["build_runner"].is_null())
                }) && any_output_dir(root, &["build/packages", "build/generated"]),
            "Flutter SDK 依赖，或 build_runner 依赖 + 生成结构",
        );
    }
    // Multiple tools may share an output name; prefer a proven rule.
    result.sort_by_key(|c| !c.proven);
    let mut seen = HashSet::new();
    result.retain(|c| seen.insert(c.relative.clone()));
    result
}
fn has_file_suffix(root: &Path, suffix: &str) -> bool {
    if path_safety::existing_path(root).is_err() {
        return false;
    }
    WalkDir::new(root)
        .max_depth(4)
        .follow_links(false)
        .into_iter()
        .filter_entry(|e| {
            !e.file_type().is_symlink()
                && fs::symlink_metadata(e.path()).is_ok_and(|m| !placeholder(&m))
        })
        .filter_map(Result::ok)
        .any(|e| e.file_type().is_file() && e.file_name().to_string_lossy().ends_with(suffix))
}
fn generated_name(name: &str) -> bool {
    matches!(
        name,
        "node_modules"
            | ".venv"
            | "venv"
            | "__pycache__"
            | "target"
            | "build"
            | "dist"
            | "bin"
            | "obj"
            | ".build"
            | ".dart_tool"
            | ".gradle"
            | ".next"
            | ".nuxt"
            | "vendor"
            | "site-packages"
            | "dist-packages"
    )
}
fn excluded(path: &Path, exclusions: &[PathBuf]) -> bool {
    if exclusions.iter().any(|p| path.starts_with(p)) || !path_safety::readable(path) {
        return true;
    }
    path.ancestors().any(|ancestor| {
        let name = ancestor.file_name().unwrap_or_default().to_string_lossy();
        matches!(
            name.as_ref(),
            ".git"
                | ".Trash"
                | "Library"
                | "Applications"
                | ".npm"
                | ".pnpm-store"
                | ".yarn"
                | ".cache"
                | ".cargo"
                | ".rustup"
                | ".m2"
                | ".pub-cache"
                | ".nuget"
                | ".docker"
                | ".vscode"
                | ".vscode-insiders"
                | ".cursor"
                | ".codex"
                | ".agents"
                | ".config"
                | ".local"
                | ".nvm"
                | ".volta"
                | ".asdf"
                | ".bun"
                | ".deno"
                | ".swiftpm"
                | ".gem"
                | ".rbenv"
        ) || name.ends_with(".app")
            || name.ends_with(".photoslibrary")
            || name.ends_with(".icloud")
    })
}
// Generated sources, copied resources and package fixtures are disposable within
// a proven tool-owned output directory. VCS metadata still marks a repository boundary.
fn repository_metadata(path: &Path) -> bool {
    matches!(
        path.file_name().and_then(|n| n.to_str()),
        Some(".git" | ".hg" | ".svn")
    )
}
// Includes metadata identities and timestamps, so a changed tree needs a fresh scan.
fn inspect_tree(target: &Path, cancel: &AtomicBool) -> Result<(u64, u64), String> {
    path_safety::validate_delete(target)?;
    let mut bytes = 0;
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    let mut inodes = HashSet::new();
    let root_meta = fs::symlink_metadata(target).map_err(|e| e.to_string())?;
    if !root_meta.is_dir() || placeholder(&root_meta) {
        return Err("不是本地普通目录".into());
    }
    for entry in WalkDir::new(target).follow_links(false).sort_by_file_name() {
        cancelled(cancel)?;
        let entry = entry.map_err(|e| format!("无法完整检查：{e}"))?;
        let m = fs::symlink_metadata(entry.path()).map_err(|e| e.to_string())?;
        if placeholder(&m) {
            return Err("包含云端占位文件，未读取或下载".into());
        }
        if repository_metadata(entry.path()) {
            return Err(format!(
                "目录包含版本控制元数据，已保护：{}",
                entry.path().display()
            ));
        }
        if target.file_name().is_some_and(|s| s == "__pycache__")
            && m.is_file()
            && !entry
                .path()
                .extension()
                .is_some_and(|s| s == "pyc" || s == "pyo")
        {
            return Err(format!(
                "字节码目录包含非字节码文件，需手动检查：{}",
                entry.path().display()
            ));
        }
        if !m.is_file() && !m.is_dir() && !m.is_symlink() {
            return Err("包含非常规文件".into());
        }
        entry.path().hash(&mut hasher);
        m.len().hash(&mut hasher);
        m.modified().ok().hash(&mut hasher);
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            if !m.is_symlink() && m.dev() != root_meta.dev() {
                return Err("目录中存在其他挂载卷".into());
            }
            (m.dev(), m.ino(), m.ctime(), m.ctime_nsec()).hash(&mut hasher);
            if !m.is_dir() && inodes.insert((m.dev(), m.ino())) {
                bytes += m.blocks() * 512;
            }
        }
        #[cfg(not(unix))]
        if !m.is_dir() {
            bytes += m.len();
        }
    }
    Ok((bytes, hasher.finish()))
}
fn measure_locked(target: &Path, cancel: &AtomicBool) -> Option<u64> {
    path_safety::existing_path(target).ok()?;
    let mut bytes = 0;
    let mut seen = HashSet::new();
    #[cfg(unix)]
    let root_device = {
        use std::os::unix::fs::MetadataExt;
        fs::symlink_metadata(target).ok()?.dev()
    };
    for entry in WalkDir::new(target).follow_links(false) {
        cancelled(cancel).ok()?;
        let entry = entry.ok()?;
        let m = fs::symlink_metadata(entry.path()).ok()?;
        if placeholder(&m) {
            return None;
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            if !m.is_symlink() && m.dev() != root_device {
                return None;
            }
            if !m.is_dir() && seen.insert((m.dev(), m.ino())) {
                bytes += m.blocks() * 512;
            }
        }
        #[cfg(not(unix))]
        if !m.is_dir() {
            bytes += m.len();
        }
    }
    Some(bytes)
}
fn tracked_guard(project: &Path, target: &Path) -> Result<(), String> {
    let Some(repo_hint) = project
        .ancestors()
        .find(|p| fs::symlink_metadata(p.join(".git")).is_ok())
    else {
        return Ok(());
    };
    let output = Command::new("/usr/bin/git")
        .arg("--no-optional-locks")
        .arg("-C")
        .arg(repo_hint)
        .args(["ls-files", "--cached", "-z", "--"])
        .arg(target.strip_prefix(repo_hint).map_err(|e| e.to_string())?)
        .env("GIT_LITERAL_PATHSPECS", "1")
        .output()
        .map_err(|e| format!("无法检查 Git 跟踪状态：{e}"))?;
    if !output.status.success() {
        return Err("无法可靠读取 Git 跟踪状态，需手动检查".into());
    }
    if !output.stdout.is_empty() {
        return Err("目录包含 Git 跟踪文件，已保护".into());
    }
    Ok(())
}
fn validate_candidate(
    project: &Path,
    rule: &Candidate,
    cancel: &AtomicBool,
) -> Result<(u64, u64), String> {
    if !rule.proven {
        return Err("缺少可靠的生成标记，需手动检查".into());
    }
    let target = path_safety::validate_child(project, &project.join(&rule.relative))?;
    tracked_guard(project, &target)?;
    inspect_tree(&target, cancel)
}
fn warning(job: &Arc<Mutex<Option<Job>>>, message: String) {
    if let Some(j) = lock(job).as_mut() {
        j.scan.skipped_count += 1;
        if j.scan.warnings.len() < 200 {
            j.scan.warnings.push(message);
        }
    }
}
fn analyze(
    root: &Path,
    task: &str,
    cancel: &AtomicBool,
    exclusions: &[PathBuf],
) -> (DevProject, HashMap<String, Authorization>) {
    let eco = ecosystems(root);
    let mut rules = candidates(root);
    let mut modified = None;
    let mut complete_time = true;
    let python = eco.iter().any(|s| s == "Python");
    let mut walk = WalkDir::new(root).follow_links(false).into_iter();
    while let Some(entry) = walk.next() {
        if cancelled(cancel).is_err() {
            complete_time = false;
            break;
        }
        let entry = match entry {
            Ok(e) => e,
            Err(_) => {
                complete_time = false;
                continue;
            }
        };
        let path = entry.path();
        if entry.depth() == 0 {
            continue;
        }
        if entry.file_type().is_symlink() {
            continue;
        }
        if fs::symlink_metadata(path).map_or(true, |m| placeholder(&m)) {
            complete_time = false;
            if entry.file_type().is_dir() {
                walk.skip_current_dir();
            }
            continue;
        }
        if excluded(path, exclusions) {
            if entry.file_type().is_dir() {
                walk.skip_current_dir();
            }
            continue;
        }
        if entry.file_type().is_dir() && environment_kind(path).is_some() {
            walk.skip_current_dir();
            continue;
        }
        let name = entry.file_name().to_string_lossy();
        if entry.file_type().is_dir() && generated_name(&name) {
            if python && name == "__pycache__" {
                rules.push(Candidate {
                    relative: path.strip_prefix(root).unwrap().into(),
                    dependency: false,
                    proven: true,
                    evidence: "Python 项目 + __pycache__ 字节码目录".into(),
                });
            }
            walk.skip_current_dir();
            continue;
        }
        if entry.file_type().is_dir() && !ecosystems(path).is_empty() {
            walk.skip_current_dir();
            continue;
        }
        if entry.file_type().is_file() {
            match fs::symlink_metadata(path) {
                Ok(m) if !placeholder(&m) => match m
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                {
                    Some(t) => modified = Some(modified.unwrap_or(0).max(t.as_secs())),
                    None => complete_time = false,
                },
                _ => complete_time = false,
            }
        }
    }
    let project_id = format!("{task}:{}", root.display());
    let mut auth = HashMap::new();
    let mut items = vec![];
    for rule in rules {
        let path = root.join(&rule.relative);
        let id = format!("{project_id}:{}", rule.relative.display());
        let checked = if exclusions
            .iter()
            .any(|p| path.starts_with(p) || p.starts_with(&path))
        {
            Err("目录包含已排除的位置".into())
        } else {
            validate_candidate(root, &rule, cancel)
        };
        let (bytes, selectable, reason) = match checked {
            Ok((bytes, fingerprint)) => match FileIdentity::capture(&path) {
                Ok(identity) => {
                    auth.insert(
                        id.clone(),
                        Authorization {
                            project: root.into(),
                            target: path.clone(),
                            identity,
                            fingerprint,
                            rule: rule.clone(),
                        },
                    );
                    (bytes, true, None)
                }
                Err(e) => (0, false, Some(e)),
            },
            Err(e) => (measure_locked(&path, cancel).unwrap_or(0), false, Some(e)),
        };
        items.push(DevItem {
            id,
            path: path.to_string_lossy().into(),
            label: rule.relative.to_string_lossy().into(),
            kind: if rule.dependency {
                "安装依赖"
            } else {
                "构建缓存"
            }
            .into(),
            bytes,
            selectable,
            reason,
            evidence: rule.evidence,
        });
    }
    let complete = !cancel.load(Ordering::Relaxed);
    if !complete {
        auth.clear();
        for item in &mut items {
            item.selectable = false;
            item.reason = Some("统计未完成，请重新扫描".into());
        }
    }
    (
        DevProject {
            id: project_id,
            name: root
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .into(),
            path: root.to_string_lossy().into(),
            ecosystems: eco,
            modified_at: if complete_time { modified } else { None },
            complete,
            items,
            restore_hint:
                "根据项目 README 和锁文件重新安装依赖，再使用原来的构建命令。此处不会运行项目脚本。"
                    .into(),
        },
        auth,
    )
}
fn run_scan(
    job: Arc<Mutex<Option<Job>>>,
    roots: Vec<PathBuf>,
    exclusions: Vec<PathBuf>,
    task: String,
    cancel: Arc<AtomicBool>,
) {
    let mut seen = HashSet::new();
    let mut pending: Vec<_> = roots
        .iter()
        .cloned()
        .map(|root| {
            let inventory_only = is_managed_environment_path(&root);
            (root, inventory_only)
        })
        .collect();
    if let Some(home) = dirs::home_dir() {
        for path in managed_environment_roots(&home) {
            if roots.iter().any(|root| path.starts_with(root))
                && path.is_dir()
                && path_safety::existing_path(&path).is_ok()
            {
                pending.push((path, true));
            }
        }
    }
    while let Some((root, inventory_only)) = pending.pop() {
        let mut walker = WalkDir::new(&root).follow_links(false).into_iter();
        while let Some(entry) = walker.next() {
            if cancel.load(Ordering::Relaxed) {
                break;
            }
            let entry = match entry {
                Ok(e) => e,
                Err(e) => {
                    warning(&job, e.to_string());
                    continue;
                }
            };
            let path = entry.path();
            if entry.file_type().is_symlink() {
                continue;
            }
            if if inventory_only {
                exclusions.iter().any(|p| path.starts_with(p)) || !path_safety::readable(path)
            } else {
                excluded(path, &exclusions)
            } {
                if entry.file_type().is_dir() {
                    walker.skip_current_dir();
                }
                continue;
            }
            let Ok(meta) = fs::symlink_metadata(path) else {
                warning(&job, format!("无法读取 {}", path.display()));
                continue;
            };
            if placeholder(&meta) {
                warning(&job, format!("云端占位内容：{}", path.display()));
                if entry.file_type().is_dir() {
                    walker.skip_current_dir();
                }
                continue;
            }
            if !entry.file_type().is_dir() {
                continue;
            }
            if let Some(j) = lock(&job).as_mut() {
                j.scan.current_path = path.to_string_lossy().into();
            }
            if let Some(kind) = environment_kind(path) {
                walker.skip_current_dir();
                if seen.insert(path.to_path_buf()) {
                    match measure_environment(path, kind, &cancel, &exclusions) {
                        Ok(env) if env.bytes > MIN_DISPLAY_BYTES => {
                            if let Some(j) = lock(&job).as_mut() {
                                j.scan.environments.push(env);
                            }
                        }
                        Ok(_) => (),
                        Err(e) => warning(&job, format!("{}：{e}", path.display())),
                    }
                    if kind == "Conda"
                        && path.join("envs").is_dir()
                        && path_safety::existing_path(&path.join("envs")).is_ok()
                    {
                        pending.push((path.join("envs"), inventory_only));
                    }
                }
                continue;
            }
            if generated_name(&entry.file_name().to_string_lossy())
                || entry.file_name() == "site-packages"
                || entry.file_name() == "dist-packages"
            {
                walker.skip_current_dir();
                continue;
            }
            if !inventory_only && !ecosystems(path).is_empty() && seen.insert(path.to_path_buf()) {
                let (mut project, mut auth) = analyze(path, &task, &cancel, &exclusions);
                retain_large_items(&mut project, &mut auth);
                if project.modified_at.is_none() {
                    warning(
                        &job,
                        format!("无法完整统计源码修改时间：{}", path.display()),
                    );
                }
                if let Some(j) = lock(&job).as_mut() {
                    if !project.items.is_empty() {
                        j.scan.projects.push(project);
                    }
                    j.authorized.extend(auth);
                }
            }
        }
    }
    if let Some(j) = lock(&job).as_mut() {
        j.scan.status = if cancel.load(Ordering::Relaxed) {
            "cancelled"
        } else {
            "completed"
        }
        .into();
        j.scan.current_path.clear();
    }
}
fn expand(value: &str) -> PathBuf {
    if value == "~" {
        dirs::home_dir().unwrap_or_default()
    } else if let Some(rest) = value.strip_prefix("~/") {
        dirs::home_dir().unwrap_or_default().join(rest)
    } else {
        value.into()
    }
}
#[tauri::command]
pub async fn start_project_scan(
    roots: Vec<String>,
    exclusions: Vec<String>,
    state: tauri::State<'_, DeveloperState>,
) -> Result<String, String> {
    let home = dirs::home_dir().ok_or("无法确定用户目录")?;
    let roots = if roots.is_empty() {
        vec![home.to_string_lossy().into_owned()]
    } else {
        roots
    };
    let mut normalized = vec![];
    for root in roots {
        let path = path_safety::existing_path(&expand(&root))?;
        if !path.is_dir()
            || (excluded(&path, &[]) && !is_managed_environment_path(&path))
            || (environment_kind(&path).is_none()
                && path
                    .ancestors()
                    .any(|p| generated_name(&p.file_name().unwrap_or_default().to_string_lossy())))
        {
            return Err("扫描位置不是可读取的目录".into());
        }
        normalized.push(path);
    }
    normalized.sort();
    normalized.dedup();
    let all = normalized.clone();
    normalized.retain(|p| !all.iter().any(|other| other != p && p.starts_with(other)));
    let exclusions = exclusions
        .iter()
        .map(|s| path_safety::existing_path(&expand(s)))
        .collect::<Result<Vec<_>, _>>()?;
    let task = format!("dev-{}", state.sequence.fetch_add(1, Ordering::Relaxed));
    let cancel = Arc::new(AtomicBool::new(false));
    {
        let mut guard = lock(&state.job);
        if guard
            .as_ref()
            .is_some_and(|j| j.scan.status == "scanning" || j.cleaning)
        {
            return Err("已有扫描或清理任务正在进行".into());
        }
        *guard = Some(Job {
            scan: ProjectScan {
                task_id: task.clone(),
                status: "scanning".into(),
                ..Default::default()
            },
            cancel: cancel.clone(),
            authorized: HashMap::new(),
            cleaning: false,
        });
    }
    let job = state.job.clone();
    let id = task.clone();
    tauri::async_runtime::spawn_blocking(move || run_scan(job, normalized, exclusions, id, cancel));
    Ok(task)
}
#[tauri::command]
pub fn get_project_scan(
    task_id: String,
    state: tauri::State<'_, DeveloperState>,
) -> Result<ProjectScan, String> {
    lock(&state.job)
        .as_ref()
        .filter(|j| j.scan.task_id == task_id)
        .map(|j| j.scan.clone())
        .ok_or("扫描结果已过期".into())
}
#[tauri::command]
pub fn cancel_project_scan(
    task_id: String,
    state: tauri::State<'_, DeveloperState>,
) -> Result<(), String> {
    let guard = lock(&state.job);
    let job = guard
        .as_ref()
        .filter(|j| j.scan.task_id == task_id)
        .ok_or("扫描结果已过期")?;
    job.cancel.store(true, Ordering::Relaxed);
    Ok(())
}
#[derive(Serialize)]
pub struct ProjectCleanResult {
    pub id: String,
    pub status: String,
    pub message: String,
    pub processed_bytes: u64,
    pub remaining_bytes: Option<u64>,
}
fn revalidate_authorization(auth: &Authorization) -> Result<u64, String> {
    auth.identity.verify(&auth.target)?;
    let refreshed = if auth
        .rule
        .relative
        .file_name()
        .is_some_and(|s| s == "__pycache__")
        && ecosystems(&auth.project).iter().any(|s| s == "Python")
    {
        Some(auth.rule.clone())
    } else {
        candidates(&auth.project)
            .into_iter()
            .find(|c| c.relative == auth.rule.relative)
    };
    let rule = refreshed.ok_or("项目或依赖标记已经变化，请重新扫描")?;
    let (bytes, fingerprint) = validate_candidate(&auth.project, &rule, &AtomicBool::new(false))?;
    if fingerprint != auth.fingerprint {
        return Err("目录内容在扫描后发生变化，请重新扫描".into());
    }
    Ok(bytes)
}
fn clean_authorized(auth: &Authorization) -> Result<u64, (&'static str, String)> {
    let bytes = revalidate_authorization(auth).map_err(|e| ("skipped", e))?;
    deletion::execute(&auth.target, &auth.identity, DeletionMode::Permanent)
        .map_err(|e| ("failed", e))?;
    Ok(bytes)
}
fn take_authorizations(
    job: &mut Job,
    task_id: &str,
    item_ids: Vec<String>,
    confirmed: bool,
) -> Result<Vec<(String, Authorization)>, String> {
    if !confirmed {
        return Err("永久删除需要明确确认".into());
    }
    if job.scan.task_id != task_id {
        return Err("扫描结果已过期".into());
    }
    if job.cleaning || job.scan.status == "scanning" {
        return Err("请等待当前任务结束".into());
    }
    if item_ids.is_empty() || item_ids.iter().any(|id| !job.authorized.contains_key(id)) {
        return Err("包含未授权或已处理的清理项，请重新扫描".into());
    }
    job.cleaning = true;
    let mut seen = HashSet::new();
    Ok(item_ids
        .into_iter()
        .filter(|id| seen.insert(id.clone()))
        .map(|id| {
            let auth = job.authorized.remove(&id).unwrap();
            (id, auth)
        })
        .collect())
}
#[tauri::command]
pub async fn clean_project_items(
    task_id: String,
    item_ids: Vec<String>,
    permanent_confirmed: bool,
    state: tauri::State<'_, DeveloperState>,
) -> Result<Vec<ProjectCleanResult>, String> {
    let selected = {
        let mut guard = lock(&state.job);
        let job = guard.as_mut().ok_or("请先扫描开发项目")?;
        take_authorizations(job, &task_id, item_ids, permanent_confirmed)?
    };
    let shared = state.job.clone();
    let worker = tauri::async_runtime::spawn_blocking(move || {
        selected
            .into_iter()
            .map(|(id, auth)| match clean_authorized(&auth) {
                Ok(bytes) => ProjectCleanResult {
                    id,
                    status: "success".into(),
                    message: "已永久删除".into(),
                    processed_bytes: bytes,
                    remaining_bytes: Some(0),
                },
                Err((status, message)) => ProjectCleanResult {
                    id,
                    status: status.into(),
                    message,
                    processed_bytes: 0,
                    remaining_bytes: measure_locked(&auth.target, &AtomicBool::new(false)),
                },
            })
            .collect::<Vec<_>>()
    })
    .await;
    let mut guard = lock(&shared);
    if let Some(job) = guard.as_mut() {
        job.cleaning = false;
        if let Ok(results) = &worker {
            for result in results {
                for project in &mut job.scan.projects {
                    if result.status == "success" {
                        project.items.retain(|i| i.id != result.id);
                    } else if let Some(item) = project.items.iter_mut().find(|i| i.id == result.id)
                    {
                        item.selectable = false;
                        item.bytes = result.remaining_bytes.unwrap_or(0);
                        item.reason = Some(format!("{}；请重新扫描", result.message));
                    }
                }
            }
        }
    }
    worker.map_err(|e| format!("清理任务中断，请重新扫描：{e}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    static NUMBER: AtomicU64 = AtomicU64::new(0);
    struct Fixture(PathBuf);
    impl Fixture {
        fn new() -> Self {
            let path = std::env::temp_dir().join(format!(
                "cleanmac-dev-{}-{}",
                std::process::id(),
                NUMBER.fetch_add(1, Ordering::Relaxed)
            ));
            fs::create_dir_all(&path).unwrap();
            Self(path.canonicalize().unwrap())
        }
        fn write(&self, name: &str, data: &str) {
            let p = self.0.join(name);
            fs::create_dir_all(p.parent().unwrap()).unwrap();
            fs::write(p, data).unwrap();
        }
        fn scan(&self) -> (DevProject, HashMap<String, Authorization>) {
            analyze(&self.0, "test", &AtomicBool::new(false), &[])
        }
        fn git(&self, args: &[&str]) {
            assert!(Command::new("/usr/bin/git")
                .arg("-C")
                .arg(&self.0)
                .args(args)
                .output()
                .unwrap()
                .status
                .success());
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    // Opt-in diagnostic: calls the production scanner, never the cleanup API.
    #[test]
    #[ignore = "requires explicit CLEANMAC_SCAN_ROOT and CLEANMAC_SCAN_REPORT"]
    fn readonly_scan_report() {
        let root = PathBuf::from(std::env::var("CLEANMAC_SCAN_ROOT").expect("scan root"));
        let report = PathBuf::from(std::env::var("CLEANMAC_SCAN_REPORT").expect("report path"));
        let cancel = Arc::new(AtomicBool::new(false));
        let job = Arc::new(Mutex::new(Some(Job {
            scan: ProjectScan {
                task_id: "diagnostic".into(),
                status: "scanning".into(),
                ..Default::default()
            },
            cancel: cancel.clone(),
            authorized: HashMap::new(),
            cleaning: false,
        })));
        run_scan(
            job.clone(),
            vec![root.canonicalize().unwrap()],
            vec![],
            "diagnostic".into(),
            cancel,
        );
        let state = lock(&job);
        let scan = &state.as_ref().unwrap().scan;
        fs::write(report, serde_json::to_vec_pretty(scan).unwrap()).unwrap();
        assert_eq!(scan.status, "completed");
        println!(
            "Read-only scan: {} projects, {} skipped",
            scan.projects.len(),
            scan.skipped_count
        );
    }
    #[test]
    fn all_ecosystems_require_markers_and_preserve_project_inputs() {
        let cases = [
            ("package.json", "{}", "node_modules/a/index.js", "Node.js"),
            (
                "pyproject.toml",
                "[project]",
                "src/__pycache__/cache.pyc",
                "Python",
            ),
            ("Cargo.toml", "[package]", "target/CACHEDIR.TAG", "Rust"),
            (
                "pom.xml",
                "<project/>",
                "target/maven-status/build.txt",
                "Java / Kotlin",
            ),
            (
                "build.gradle.kts",
                "plugins {}",
                ".gradle/buildOutputCleanup/cache.properties",
                "Java / Kotlin",
            ),
            (
                "App.csproj",
                "<Project/>",
                "obj/project.assets.json",
                ".NET",
            ),
            (
                "Package.swift",
                "import PackageDescription",
                ".build/workspace-state.json",
                "Swift",
            ),
            (
                "pubspec.yaml",
                "name: demo",
                ".dart_tool/package_config.json",
                "Dart / Flutter",
            ),
        ];
        for (marker, content, artifact, eco) in cases {
            let f = Fixture::new();
            f.write(marker, content);
            f.write(artifact, "cache");
            f.write("src/source.txt", "original source");
            f.write("lockfile", "locked versions");
            let (project, auth) = f.scan();
            assert!(project.ecosystems.contains(&eco.into()), "{eco}");
            assert_eq!(auth.len(), 1, "{eco}");
            clean_authorized(auth.values().next().unwrap()).unwrap();
            assert!(!f.0.join(artifact).exists());
            assert_eq!(fs::read_to_string(f.0.join(marker)).unwrap(), content);
            assert_eq!(
                fs::read_to_string(f.0.join("src/source.txt")).unwrap(),
                "original source"
            );
            assert_eq!(
                fs::read_to_string(f.0.join("lockfile")).unwrap(),
                "locked versions"
            );
        }
    }
    #[test]
    fn unproven_build_is_locked_but_generated_sources_are_allowed() {
        let f = Fixture::new();
        f.write("Cargo.toml", "[package]");
        f.write("target/source.rs", "fn main() {}");
        let (p, auth) = f.scan();
        assert!(auth.is_empty());
        assert!(!p.items[0].selectable);
        assert!(p.items[0].bytes > 0);
        f.write("target/CACHEDIR.TAG", "cache");
        let (_, auth) = f.scan();
        assert_eq!(auth.len(), 1);
        clean_authorized(auth.values().next().unwrap()).unwrap();
        assert!(!f.0.join("target").exists());
    }
    #[test]
    fn git_tracked_content_and_broken_git_are_protected() {
        let f = Fixture::new();
        f.write("package.json", "{}");
        f.write("node_modules/custom.js", "keep");
        f.git(&["init", "-q"]);
        f.git(&["add", "node_modules"]);
        let (p, a) = f.scan();
        assert!(a.is_empty());
        assert!(p.items[0].reason.as_ref().unwrap().contains("Git"));
        fs::remove_dir_all(f.0.join(".git")).unwrap();
        f.write(".git", "gitdir: missing");
        assert!(f.scan().1.is_empty());
    }
    #[test]
    fn changed_tree_replaced_target_and_changed_marker_require_rescan() {
        let f = Fixture::new();
        f.write("package.json", "{}");
        f.write("node_modules/a.js", "old");
        let (_, a) = f.scan();
        let auth = a.values().next().unwrap();
        f.write("node_modules/b.js", "new");
        assert!(clean_authorized(auth).is_err());
        let (_, a) = f.scan();
        let auth = a.values().next().unwrap();
        fs::rename(f.0.join("node_modules"), f.0.join("saved")).unwrap();
        f.write("node_modules/a.js", "replaced");
        assert!(clean_authorized(auth).is_err());
        let (_, a) = f.scan();
        fs::remove_file(f.0.join("package.json")).unwrap();
        assert!(clean_authorized(a.values().next().unwrap()).is_err());
    }
    #[test]
    fn repository_boundaries_and_new_git_tracking_block_build_cleanup() {
        let f = Fixture::new();
        f.write("Cargo.toml", "[package]");
        f.write("target/CACHEDIR.TAG", "cache");
        f.write("target/a.o", "code");
        for name in [".git", ".svn", ".hg"] {
            let path = f.0.join("target").join(name);
            fs::create_dir_all(&path).unwrap();
            assert!(f.scan().1.is_empty(), "{name}");
            fs::remove_dir(path).unwrap();
        }
        let (_, auth) = f.scan();
        f.git(&["init", "-q"]);
        f.git(&["add", "target"]);
        assert!(clean_authorized(auth.values().next().unwrap()).is_err());
    }
    #[test]
    fn installed_package_fixtures_are_cleanable_and_project_files_survive() {
        let f = Fixture::new();
        let inputs = [
            "package.json",
            "package-lock.json",
            "src/main.ts",
            ".env",
            "local.db",
            "certificate.pem",
        ];
        for name in inputs {
            f.write(name, "project content");
        }
        for name in [
            "agent-base/test/ssl-cert-snakeoil.key",
            "public-encrypt/test/test_cert.pem",
            "pkg/src/main.ts",
            "pkg/test/.env",
            "pkg/test/local.sqlite",
            "pkg/test/id_rsa",
            "pkg/test/archive.xcarchive/info",
            "pkg/test/release.dSYM/info",
        ] {
            f.write(&format!("node_modules/{name}"), "installed package fixture");
        }
        let (project, auth) = f.scan();
        assert!(project.items[0].selectable);
        assert!(project.items[0].reason.is_none());
        assert_eq!(auth.len(), 1);
        clean_authorized(auth.values().next().unwrap()).unwrap();
        assert!(!f.0.join("node_modules").exists());
        for name in inputs {
            assert_eq!(
                fs::read_to_string(f.0.join(name)).unwrap(),
                "project content"
            );
        }
    }
    #[test]
    fn dependency_git_metadata_is_still_protected() {
        let f = Fixture::new();
        f.write("package.json", "{}");
        f.write("node_modules/pkg/index.js", "dependency");
        let (_, auth) = f.scan();
        f.write("node_modules/pkg/.git/config", "repository");
        assert!(f.scan().1.is_empty());
        assert!(clean_authorized(auth.values().next().unwrap()).is_err());
        assert!(f.0.join("node_modules/pkg/index.js").exists());
    }
    #[test]
    fn tool_output_matrix_accepts_generated_sources_resources_and_symbols() {
        let cases = [
            (
                "package.json",
                r#"{"dependencies":{"next":"*"}}"#,
                ".next/cache",
                ".next/cache/generated.ts",
            ),
            (
                "Cargo.toml",
                "[package]",
                "target",
                "target/.rustc_info.json",
            ),
            (
                "Cargo.toml",
                "[package]",
                "target",
                "target/release/.fingerprint/pkg/invoked.timestamp",
            ),
            (
                "pom.xml",
                "<project/>",
                "target",
                "target/generated-sources/Generated.java",
            ),
            (
                "build.gradle.kts",
                "plugins {}",
                "build",
                "build/intermediates/Generated.java",
            ),
            (
                "settings.gradle",
                "rootProject.name = 'demo'",
                ".gradle",
                ".gradle/8.10/checksums/checksums.lock",
            ),
            (
                "App.csproj",
                "<Project/>",
                "obj",
                "obj/Debug/net8.0/App.csproj.FileListAbsolute.txt",
            ),
            (
                "App.csproj",
                "<Project/>",
                "bin",
                "bin/Release/net8.0/App.deps.json",
            ),
            (
                "Package.swift",
                "import PackageDescription",
                ".build",
                ".build/build.db",
            ),
            (
                "pubspec.yaml",
                "name: demo",
                ".dart_tool",
                ".dart_tool/flutter_build/generated_main.dart",
            ),
            (
                "pubspec.yaml",
                "name: demo\ndependencies:\n  flutter:\n    sdk: flutter",
                "build",
                "build/ios/GeneratedPluginRegistrant.m",
            ),
            (
                "pubspec.yaml",
                "name: demo\ndependencies:\n  flutter:\n    sdk: flutter",
                "build",
                "build/web/main.dart.js",
            ),
            (
                "pubspec.yaml",
                "name: demo\ndev_dependencies:\n  build_runner: ^2.0.0",
                "build",
                "build/packages/demo/generated.dart",
            ),
            ("build.gradle", "plugins {}", "build", "build/libs/demo.jar"),
            (
                "App.csproj",
                "<Project/>",
                "bin",
                "bin/Release/net8.0/App.runtimeconfig.json",
            ),
        ];
        for (manifest, content, output, marker) in cases {
            let f = Fixture::new();
            f.write(manifest, content);
            f.write(marker, "generated");
            let inputs = [
                "src/main.rs",
                "lib/main.dart",
                "src/main/java/App.java",
                "Sources/App.swift",
                "Cargo.lock",
                "pubspec.lock",
                "Package.resolved",
                "package-lock.json",
                ".env",
                "cert.pem",
                "data/local.db",
                "releases/App.xcarchive/info",
                "releases/App.dSYM/info",
            ];
            for name in inputs {
                f.write(name, "user content");
            }
            for name in [
                "generated.dart",
                "generated.java",
                "generated.kt",
                "generated.rs",
                "generated.swift",
                "generated.cs",
                "generated.cpp",
                "generated.h",
                "generated.py",
                "generated.ts",
                "copied/.env",
                "copied/test.pem",
                "copied/test.key",
                "copied/seed.db",
                "App.dSYM/info",
                "App.xcarchive/info",
                "copied/Cargo.lock",
            ] {
                f.write(&format!("{output}/{name}"), "reproducible output");
            }
            let (project, auth) = f.scan();
            assert_eq!(
                auth.len(),
                1,
                "{manifest} / {marker}: {:?}",
                project.items.iter().map(|i| &i.reason).collect::<Vec<_>>()
            );
            clean_authorized(auth.values().next().unwrap()).unwrap();
            assert!(!f.0.join(output).exists());
            assert_eq!(fs::read_to_string(f.0.join(manifest)).unwrap(), content);
            for name in inputs {
                assert_eq!(fs::read_to_string(f.0.join(name)).unwrap(), "user content");
            }
        }
    }
    #[test]
    fn flutter_both_targets_cleanup_and_manifest_change_is_rechecked() {
        let f = Fixture::new();
        let manifest = "name: demo\ndependencies:\n  flutter:\n    sdk: flutter";
        f.write("pubspec.yaml", manifest);
        f.write(".dart_tool/package_config.json", "{}");
        f.write("build/macos/Build/Generated.swift", "generated");
        let (_, auth) = f.scan();
        assert_eq!(auth.len(), 2);
        let build = auth
            .values()
            .find(|a| a.rule.relative == Path::new("build"))
            .unwrap();
        f.write("pubspec.yaml", "name: ordinary_dart");
        assert!(clean_authorized(build).is_err());
        f.write("pubspec.yaml", manifest);
        let (_, auth) = f.scan();
        let cache = auth
            .values()
            .find(|a| a.rule.relative == Path::new(".dart_tool"))
            .unwrap();
        clean_authorized(cache).unwrap();
        let build = auth
            .values()
            .find(|a| a.rule.relative == Path::new("build"))
            .unwrap();
        clean_authorized(build).unwrap();
    }
    #[test]
    fn ordinary_build_names_and_fake_flutter_declarations_are_not_authorized() {
        for manifest in [
            "name: dart_only",
            "name: demo\n# flutter: sdk: flutter",
            "dependencies:\n  flutter: some_path",
        ] {
            let f = Fixture::new();
            f.write("pubspec.yaml", manifest);
            f.write("build/main.dart", "source");
            assert!(f.scan().1.is_empty());
        }
        let f = Fixture::new();
        f.write("build/main.dart", "source");
        f.write("target/main.rs", "source");
        f.write(".dart_tool/main.dart", "source");
        assert!(f.scan().0.items.is_empty());
    }
    #[cfg(unix)]
    #[test]
    fn linked_generation_markers_cannot_authorize_unproven_builds() {
        use std::os::unix::fs::symlink;
        let f = Fixture::new();
        let external = Fixture::new();
        f.write("build.gradle", "plugins {}");
        f.write("build/keep.txt", "user content");
        external.write("generated/Generated.java", "external");
        symlink(external.0.join("generated"), f.0.join("build/generated")).unwrap();
        assert!(f.scan().1.is_empty());
        f.write(".gradle/keep.txt", "user content");
        external.write("buildOutputCleanup/cache.properties", "generated");
        symlink(
            external.0.join("buildOutputCleanup"),
            f.0.join(".gradle/buildOutputCleanup"),
        )
        .unwrap();
        assert!(f.scan().1.is_empty());
    }
    #[test]
    fn shared_output_name_uses_the_proven_ecosystem_rule() {
        let f = Fixture::new();
        f.write("Cargo.toml", "[package]");
        f.write("pom.xml", "<project/>");
        f.write("target/maven-status/compiled", "generated");
        assert_eq!(f.scan().1.len(), 1);
        f.write("build.gradle", "plugins {}");
        f.write(
            "pubspec.yaml",
            "dependencies:\n  flutter:\n    sdk: flutter",
        );
        f.write("build/web/main.dart.js", "generated");
        assert_eq!(f.scan().1.len(), 2);
    }
    #[test]
    fn nested_projects_are_distinct_and_dependencies_are_not_projects() {
        let f = Fixture::new();
        f.write("package.json", "{}");
        f.write("node_modules/pkg/package.json", "{}");
        f.write("packages/child/Cargo.toml", "[package]");
        f.write("packages/child/target/CACHEDIR.TAG", "cached");
        f.write("source.txt", "source");
        fs::write(
            f.0.join("node_modules/pkg/data.bin"),
            vec![1_u8; MIN_DISPLAY_BYTES as usize + 8192],
        )
        .unwrap();
        fs::write(
            f.0.join("packages/child/target/data.bin"),
            vec![1_u8; MIN_DISPLAY_BYTES as usize + 8192],
        )
        .unwrap();
        let state = Arc::new(Mutex::new(Some(Job {
            scan: ProjectScan {
                task_id: "test".into(),
                status: "scanning".into(),
                ..Default::default()
            },
            cancel: Arc::new(AtomicBool::new(false)),
            authorized: HashMap::new(),
            cleaning: false,
        })));
        run_scan(
            state.clone(),
            vec![f.0.clone()],
            vec![],
            "test".into(),
            Arc::new(AtomicBool::new(false)),
        );
        let guard = lock(&state);
        let j = guard.as_ref().unwrap();
        assert_eq!(j.scan.projects.len(), 2);
        assert_eq!(j.authorized.len(), 2);
        assert_eq!(j.scan.status, "completed");
    }
    #[test]
    fn cancellation_and_exclusions_disable_targets() {
        let f = Fixture::new();
        f.write("package.json", "{}");
        f.write("node_modules/a.js", "keep");
        let (p, a) = analyze(&f.0, "test", &AtomicBool::new(true), &[]);
        assert!(!p.complete);
        assert!(a.is_empty());
        assert!(p.items.iter().all(|i| !i.selectable));
        let (_, a) = analyze(
            &f.0,
            "test",
            &AtomicBool::new(false),
            &[f.0.join("node_modules/a.js")],
        );
        assert!(a.is_empty());
    }
    #[cfg(unix)]
    #[test]
    fn symlink_targets_are_rejected_internal_links_are_never_followed() {
        use std::os::unix::fs::symlink;
        let f = Fixture::new();
        let external = Fixture::new();
        external.write("keep.js", "source");
        f.write("package.json", "{}");
        symlink(&external.0, f.0.join("node_modules")).unwrap();
        assert!(f.scan().1.is_empty());
        fs::remove_file(f.0.join("node_modules")).unwrap();
        f.write("node_modules/a.js", "dependency");
        symlink(&external.0, f.0.join("node_modules/linked")).unwrap();
        let (_, auth) = f.scan();
        clean_authorized(auth.values().next().unwrap()).unwrap();
        assert!(external.0.join("keep.js").exists());
    }
    #[cfg(unix)]
    #[test]
    fn hardlinks_are_counted_once_and_external_content_survives() {
        let f = Fixture::new();
        let external = Fixture::new();
        f.write("package.json", "{}");
        external.write("package", "dependency");
        fs::create_dir_all(f.0.join("node_modules")).unwrap();
        fs::hard_link(external.0.join("package"), f.0.join("node_modules/one")).unwrap();
        fs::hard_link(external.0.join("package"), f.0.join("node_modules/two")).unwrap();
        use std::os::unix::fs::MetadataExt;
        let (p, auth) = f.scan();
        assert_eq!(
            p.items[0].bytes,
            fs::metadata(external.0.join("package")).unwrap().blocks() * 512
        );
        clean_authorized(auth.values().next().unwrap()).unwrap();
        assert!(external.0.join("package").exists());
    }
    #[test]
    fn python_nested_bytecode_and_next_framework_validation() {
        let f = Fixture::new();
        f.write("requirements.txt", "numpy");
        f.write("src/__pycache__/a.pyc", "cache");
        f.write("src/main.py", "print('keep')");
        let (_, a) = f.scan();
        assert_eq!(a.len(), 1);
        clean_authorized(a.values().next().unwrap()).unwrap();
        assert!(f.0.join("src/main.py").exists());
        f.write("package.json", "{}");
        f.write(".next/cache/item", "cache");
        assert!(f.scan().1.is_empty());
        f.write("package.json", r#"{"dependencies":{"next":"1"}}"#);
        assert_eq!(f.scan().1.len(), 1);
    }
    #[test]
    fn authorization_rejects_stale_unconfirmed_unknown_and_repeated_ids() {
        let f = Fixture::new();
        f.write("package.json", "{}");
        f.write("node_modules/a.js", "cache");
        let (project, authorized) = f.scan();
        let id = project.items[0].id.clone();
        let mut job = Job {
            scan: ProjectScan {
                task_id: "test".into(),
                status: "completed".into(),
                projects: vec![project],
                ..Default::default()
            },
            cancel: Arc::new(AtomicBool::new(false)),
            authorized,
            cleaning: false,
        };
        assert!(take_authorizations(&mut job, "old", vec![id.clone()], true).is_err());
        assert!(take_authorizations(&mut job, "test", vec![id.clone()], false).is_err());
        assert!(take_authorizations(
            &mut job,
            "test",
            vec![id.clone(), "/tmp/forged".into()],
            true
        )
        .is_err());
        assert_eq!(job.authorized.len(), 1);
        job.scan.status = "scanning".into();
        assert!(take_authorizations(&mut job, "test", vec![id.clone()], true).is_err());
        job.scan.status = "completed".into();
        let selected =
            take_authorizations(&mut job, "test", vec![id.clone(), id.clone()], true).unwrap();
        assert_eq!(selected.len(), 1);
        assert!(take_authorizations(&mut job, "test", vec![id.clone()], true).is_err());
        job.cleaning = false;
        assert!(take_authorizations(&mut job, "test", vec![id], true).is_err());
        assert!(f.0.join("node_modules/a.js").exists());
    }
    #[test]
    fn modification_time_ignores_dependencies_and_nested_projects() {
        use std::time::{Duration, SystemTime};
        let f = Fixture::new();
        f.write("package.json", "{}");
        f.write("source.js", "keep");
        f.write("node_modules/a.js", "new dependency");
        f.write("child/Cargo.toml", "new nested project");
        for name in ["package.json", "source.js"] {
            fs::File::open(f.0.join(name))
                .unwrap()
                .set_times(
                    fs::FileTimes::new()
                        .set_modified(SystemTime::UNIX_EPOCH + Duration::from_secs(1000)),
                )
                .unwrap();
        }
        assert_eq!(f.scan().0.modified_at, Some(1000));
    }
    #[test]
    fn global_tool_data_is_excluded_from_discovery() {
        let f = Fixture::new();
        for path in [
            ".vscode/extensions/plugin",
            ".nvm/versions/node",
            "Library/Developer",
            ".cargo/registry",
            ".local/share/pnpm",
        ] {
            f.write(&format!("{path}/package.json"), "{}");
        }
        let state = Arc::new(Mutex::new(Some(Job {
            scan: ProjectScan::default(),
            cancel: Arc::new(AtomicBool::new(false)),
            authorized: HashMap::new(),
            cleaning: false,
        })));
        run_scan(
            state.clone(),
            vec![f.0.clone()],
            vec![],
            "test".into(),
            Arc::new(AtomicBool::new(false)),
        );
        assert!(lock(&state).as_ref().unwrap().scan.projects.is_empty());
        assert!(excluded(&f.0.join(".vscode/extensions/plugin"), &[]));
        assert!(excluded(&f.0.join("Library/Developer"), &[]));
    }
    #[cfg(unix)]
    #[test]
    fn unreadable_content_is_locked_and_timestamp_is_unknown() {
        use std::os::unix::fs::PermissionsExt;
        let f = Fixture::new();
        f.write("package.json", "{}");
        f.write("node_modules/private/item", "keep");
        f.write("source/private.txt", "keep");
        let dirs = [f.0.join("node_modules/private"), f.0.join("source")];
        for path in &dirs {
            fs::set_permissions(path, fs::Permissions::from_mode(0o000)).unwrap();
        }
        let restricted = fs::read_dir(&dirs[0]).is_err();
        let (project, auth) = f.scan();
        for path in &dirs {
            fs::set_permissions(path, fs::Permissions::from_mode(0o700)).unwrap();
        }
        if restricted {
            assert!(auth.is_empty());
            assert_eq!(project.modified_at, None);
            assert!(!project.items[0].selectable);
        }
        assert!(f.0.join("source/private.txt").exists());
    }
    fn scan_fixture(f: &Fixture) -> (ProjectScan, usize) {
        let state = Arc::new(Mutex::new(Some(Job {
            scan: ProjectScan::default(),
            cancel: Arc::new(AtomicBool::new(false)),
            authorized: HashMap::new(),
            cleaning: false,
        })));
        run_scan(
            state.clone(),
            vec![f.0.clone()],
            vec![],
            "test".into(),
            Arc::new(AtomicBool::new(false)),
        );
        let guard = lock(&state);
        let job = guard.as_ref().unwrap();
        (job.scan.clone(), job.authorized.len())
    }
    #[test]
    fn strict_fifty_megabyte_threshold_also_removes_authorizations() {
        let f = Fixture::new();
        f.write("package.json", "{}");
        f.write("node_modules/a.js", "small");
        assert!(scan_fixture(&f).0.projects.is_empty());
        assert_eq!(scan_fixture(&f).1, 0);
        let (mut project, mut auth) = f.scan();
        project.items[0].bytes = MIN_DISPLAY_BYTES;
        retain_large_items(&mut project, &mut auth);
        assert!(project.items.is_empty());
        assert!(auth.is_empty());
        let (mut project, mut auth) = f.scan();
        project.items[0].bytes = MIN_DISPLAY_BYTES + 1;
        retain_large_items(&mut project, &mut auth);
        assert_eq!(project.items.len(), 1);
        assert_eq!(auth.len(), 1);
    }
    #[test]
    fn custom_named_environment_is_one_inventory_row_not_installed_projects() {
        let f = Fixture::new();
        f.write("pyproject.toml", "[project]");
        f.write("custom-python/pyvenv.cfg", "version = 3.12");
        f.write(
            "custom-python/lib/python3.12/site-packages/fake/setup.py",
            "should never discover me",
        );
        f.write(
            "custom-python/lib/python3.12/site-packages/fake/package.json",
            "{}",
        );
        fs::create_dir_all(
            f.0.join("custom-python/lib/python3.12/site-packages/fake/node_modules"),
        )
        .unwrap();
        fs::write(
            f.0.join("custom-python/lib/python3.12/site-packages/fake/node_modules/large.bin"),
            vec![1_u8; MIN_DISPLAY_BYTES as usize + 8192],
        )
        .unwrap();
        let (scan, auth_count) = scan_fixture(&f);
        assert!(scan.projects.is_empty());
        assert_eq!(auth_count, 0);
        assert_eq!(scan.environments.len(), 1);
        let env = &scan.environments[0];
        assert_eq!(env.name, "custom-python");
        assert!(env.bytes > MIN_DISPLAY_BYTES);
        assert_eq!(
            env.created_at,
            fs::metadata(f.0.join("custom-python"))
                .unwrap()
                .created()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|t| t.as_secs())
        );
        assert!(candidates(&f.0).is_empty());
    }
    #[test]
    fn conda_children_are_separate_and_never_double_counted() {
        let f = Fixture::new();
        f.write("conda-meta/history", "base");
        f.write("pkgs/cached/pyproject.toml", "cached package");
        f.write("envs/research/conda-meta/history", "env");
        f.write(
            "envs/research/lib/site-packages/fake/pyproject.toml",
            "package",
        );
        fs::write(
            f.0.join("envs/research/large.bin"),
            vec![1_u8; MIN_DISPLAY_BYTES as usize + 8192],
        )
        .unwrap();
        let base = measure_environment(&f.0, "Conda", &AtomicBool::new(false), &[]).unwrap();
        assert!(base.bytes < MIN_DISPLAY_BYTES);
        let (scan, auth) = scan_fixture(&f);
        assert!(scan.projects.is_empty());
        assert_eq!(auth, 0);
        assert_eq!(scan.environments.len(), 1);
        assert_eq!(scan.environments[0].name, "research");
    }
    #[test]
    fn environment_metadata_honors_exclusions_cancellation_and_source_timestamps() {
        let f = Fixture::new();
        f.write("pyproject.toml", "[project]");
        f.write("runtime/pyvenv.cfg", "version = 3.12");
        f.write("runtime/lib/pyproject.toml", "package");
        assert!(measure_environment(
            &f.0.join("runtime"),
            "venv / virtualenv",
            &AtomicBool::new(true),
            &[]
        )
        .is_err());
        assert!(measure_environment(
            &f.0.join("runtime"),
            "venv / virtualenv",
            &AtomicBool::new(false),
            &[f.0.join("runtime/lib")]
        )
        .is_err());
        fs::File::open(f.0.join("pyproject.toml"))
            .unwrap()
            .set_times(
                fs::FileTimes::new()
                    .set_modified(UNIX_EPOCH + std::time::Duration::from_secs(1000)),
            )
            .unwrap();
        assert_eq!(f.scan().0.modified_at, Some(1000));
        let (scan, _) = scan_fixture(&f);
        assert!(scan.environments.is_empty());
        assert!(scan.projects.is_empty());
    }
}

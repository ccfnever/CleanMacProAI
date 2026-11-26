//! 扫描引擎 — Tauri Commands

use super::path_safety;
use crate::models::{CategoryResult, FileInfo, ScanProgress, ScanResult};
use crate::rules::{load_rules, path_matches_any, validate_rules};
use glob::glob;
use std::collections::HashSet;
use std::fs;
use std::path::Path;
use std::sync::Mutex;
use std::time::Instant;
use tauri::{Manager, State};
use walkdir::WalkDir;

const MAX_FILES_PER_CATEGORY: u64 = 80_000;
const RULES_YAML: &str = include_str!("../rules/cleanup_rules.yaml");

/// 全局扫描状态（简单实现，生产环境可换成 RwLock + cancellation token）
pub struct ScanState {
    pub progress: ScanProgress,
}

#[tauri::command]
pub async fn scan_system(app: tauri::AppHandle) -> Result<ScanResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Mutex<ScanState>>();
        scan_system_sync(&state)
    })
    .await
    .map_err(|e| e.to_string())?
}
fn scan_system_sync(state: &Mutex<ScanState>) -> Result<ScanResult, String> {
    let started_at = Instant::now();
    let rules = load_rules(RULES_YAML)?;
    if rules.version != 1 {
        return Err(format!(
            "Unsupported cleanup rules version: {}",
            rules.version
        ));
    }
    let warnings = validate_rules(&rules);
    if !warnings.is_empty() {
        return Err(warnings.join("; "));
    }

    {
        let mut scan_state = state.lock().map_err(|e| e.to_string())?;
        if scan_state.progress.is_scanning {
            return Err("正在扫描，请等待当前扫描完成".into());
        }
        scan_state.progress = ScanProgress {
            is_scanning: true,
            current_category: None,
            completed_categories: 0,
            total_categories: rules.categories.len() as u32,
            scanned_files: 0,
            found_bytes: 0,
            categories: Vec::new(),
        };
    }

    let mut categories = Vec::new();
    let mut total_size = 0_u64;
    let mut ordered_rules: Vec<_> = rules.categories.iter().collect();
    ordered_rules.sort_by(|left, right| left.0.cmp(right.0));

    for (category_id, rule) in ordered_rules {
        {
            let mut scan_state = state.lock().map_err(|e| e.to_string())?;
            if !scan_state.progress.is_scanning {
                break;
            }
            scan_state.progress.current_category = Some(rule.name.clone());
        }

        let mut file_count = 0_u64;
        let mut category_size = 0_u64;
        let mut detail_items = Vec::new();
        let mut seen_detail_paths = HashSet::new();

        for pattern in expand_rule_patterns(&rule.paths) {
            for path in glob(&pattern)
                .map_err(|e| e.to_string())?
                .filter_map(Result::ok)
            {
                collect_detail_item(
                    &path,
                    &rule.exclude,
                    &rules.always_exclude,
                    rule.min_size,
                    &mut detail_items,
                    &mut seen_detail_paths,
                );

                scan_path(
                    &path,
                    &rule.exclude,
                    &rules.always_exclude,
                    rule.min_size,
                    &mut file_count,
                    &mut category_size,
                );

                if file_count >= MAX_FILES_PER_CATEGORY {
                    break;
                }
            }
        }

        if file_count > 0 {
            total_size += category_size;
            detail_items.sort_by_key(|item| std::cmp::Reverse(item.size));
            categories.push(CategoryResult {
                id: category_id.clone(),
                name: rule.name.clone(),
                description: rule.description.clone(),
                risk: rule.risk_level(),
                file_count,
                total_size: category_size,
                files: detail_items,
            });
        }

        let mut scan_state = state.lock().map_err(|e| e.to_string())?;
        scan_state.progress.categories = categories.clone();
        scan_state.progress.completed_categories += 1;
        scan_state.progress.scanned_files += file_count;
        scan_state.progress.found_bytes += category_size;
    }

    let mut scan_state = state.lock().map_err(|e| e.to_string())?;
    scan_state.progress.is_scanning = false;
    scan_state.progress.current_category = None;

    Ok(ScanResult {
        total_size,
        categories,
        scan_duration_ms: started_at.elapsed().as_millis() as u64,
    })
}

#[tauri::command]
pub async fn get_scan_progress(state: State<'_, Mutex<ScanState>>) -> Result<ScanProgress, String> {
    let scan_state = state.lock().map_err(|e| e.to_string())?;
    Ok(scan_state.progress.clone())
}

#[tauri::command]
pub async fn cancel_scan(state: State<'_, Mutex<ScanState>>) -> Result<(), String> {
    let mut scan_state = state.lock().map_err(|e| e.to_string())?;
    scan_state.progress.is_scanning = false;
    Ok(())
}

fn expand_rule_patterns(paths: &[String]) -> Vec<String> {
    let home = dirs::home_dir().unwrap_or_default();
    paths
        .iter()
        .filter(|path| !path.contains("$("))
        .map(|path| {
            if let Some(stripped) = path.strip_prefix("~/") {
                home.join(stripped).to_string_lossy().to_string()
            } else {
                path.clone()
            }
        })
        .collect()
}

fn scan_path(
    path: &Path,
    exclude: &[String],
    global_exclude: &[String],
    min_size: u64,
    file_count: &mut u64,
    category_size: &mut u64,
) {
    if path_safety::existing_path(path).is_err()
        || !path_safety::readable(path)
        || path_matches_any(path, exclude)
        || path_matches_any(path, global_exclude)
    {
        return;
    }

    if path.is_file() {
        collect_file(path, min_size, file_count, category_size);
        return;
    }

    if !path.is_dir() {
        return;
    }

    for entry in WalkDir::new(path)
        .follow_links(false)
        .into_iter()
        .filter_entry(|entry| {
            !entry.file_type().is_symlink()
                && path_safety::readable(entry.path())
                && !path_matches_any(entry.path(), exclude)
                && !path_matches_any(entry.path(), global_exclude)
        })
        .filter_map(Result::ok)
    {
        if *file_count >= MAX_FILES_PER_CATEGORY {
            break;
        }

        let entry_path = entry.path();
        if entry_path.is_file()
            && !path_matches_any(entry_path, exclude)
            && !path_matches_any(entry_path, global_exclude)
        {
            collect_file(entry_path, min_size, file_count, category_size);
        }
    }
}

fn collect_file(path: &Path, min_size: u64, file_count: &mut u64, category_size: &mut u64) {
    if path_safety::existing_path(path).is_err() || !path_safety::readable(path) {
        return;
    }
    let Ok(metadata) = fs::symlink_metadata(path) else {
        return;
    };
    let size = metadata.len();
    if size < min_size {
        return;
    }

    *file_count += 1;
    *category_size += size;
}

fn collect_detail_item(
    path: &Path,
    exclude: &[String],
    global_exclude: &[String],
    min_size: u64,
    detail_items: &mut Vec<FileInfo>,
    seen_paths: &mut HashSet<String>,
) {
    if path_safety::existing_path(path).is_err()
        || !path_safety::readable(path)
        || path_matches_any(path, exclude)
        || path_matches_any(path, global_exclude)
    {
        return;
    }

    let Ok(metadata) = fs::metadata(path) else {
        return;
    };
    let is_dir = metadata.is_dir();
    let size = if is_dir {
        detail_path_size(path, exclude, global_exclude, min_size)
    } else {
        metadata.len()
    };

    if size < min_size {
        return;
    }

    let display = display_path(path);
    if !seen_paths.insert(display.clone()) {
        return;
    }

    detail_items.push(FileInfo {
        path: display,
        size,
        modified_at: metadata
            .modified()
            .ok()
            .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|duration| duration.as_secs().to_string()),
        is_dir,
    });
}

fn detail_path_size(
    path: &Path,
    exclude: &[String],
    global_exclude: &[String],
    min_size: u64,
) -> u64 {
    if path.is_file() {
        let Ok(metadata) = fs::metadata(path) else {
            return 0;
        };
        let size = metadata.len();
        return if size >= min_size { size } else { 0 };
    }

    if !path.is_dir() {
        return 0;
    }

    WalkDir::new(path)
        .follow_links(false)
        .into_iter()
        .filter_entry(|entry| {
            !entry.file_type().is_symlink()
                && path_safety::readable(entry.path())
                && !path_matches_any(entry.path(), exclude)
                && !path_matches_any(entry.path(), global_exclude)
        })
        .filter_map(Result::ok)
        .map(|entry| entry.into_path())
        .filter(|entry_path| {
            entry_path.is_file()
                && !path_matches_any(entry_path, exclude)
                && !path_matches_any(entry_path, global_exclude)
        })
        .filter_map(|entry_path| fs::metadata(entry_path).ok())
        .map(|metadata| metadata.len())
        .filter(|size| *size >= min_size)
        .sum()
}

fn display_path(path: &Path) -> String {
    let absolute = path.to_string_lossy().to_string();
    let Some(home) = dirs::home_dir() else {
        return absolute;
    };
    let home_text = home.to_string_lossy();
    absolute
        .strip_prefix(home_text.as_ref())
        .map(|rest| format!("~{}", rest))
        .unwrap_or(absolute)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(unix)]
    #[test]
    fn scanner_counts_and_previews_share_exclusions_and_never_follow_symlinks() {
        let root =
            std::env::temp_dir().join(format!("cleanmac-scan-safety-{}", std::process::id()));
        fs::create_dir_all(root.join("nested")).unwrap();
        let root = root.canonicalize().unwrap();
        fs::write(root.join("nested/keep.plist"), [0; 20]).unwrap();
        fs::write(root.join("nested/cache.bin"), [0; 7]).unwrap();
        fs::write(root.join("outside.bin"), [0; 11]).unwrap();
        std::os::unix::fs::symlink(root.join("outside.bin"), root.join("nested/link")).unwrap();
        let exclude = vec!["*.plist".into()];
        let mut count = 0;
        let mut size = 0;
        scan_path(
            &root.join("nested"),
            &exclude,
            &[],
            0,
            &mut count,
            &mut size,
        );
        assert_eq!((count, size), (1, 7));
        assert_eq!(detail_path_size(&root.join("nested"), &exclude, &[], 0), 7);
        scan_path(
            &root.join("nested/link"),
            &[],
            &[],
            0,
            &mut count,
            &mut size,
        );
        assert_eq!((count, size), (1, 7));
        fs::remove_dir_all(root).unwrap();
    }
}

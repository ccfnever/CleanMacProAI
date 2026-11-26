// CleanMacProAI — Tauri v2 主入口

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod core_engine;
mod models;
mod rules;

use commands::scanner::ScanState;
use commands::space_map::SpaceMapState;
use models::ScanProgress;
use std::sync::Mutex;
use tauri::Manager;

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args
        .first()
        .is_some_and(|arg| arg == commands::uninstall_authorization::HELPER_FLAG)
    {
        match commands::uninstall_authorization::run_helper(&args) {
            Ok(()) => std::process::exit(0),
            Err(reason) => {
                eprintln!("{reason}");
                std::process::exit(1);
            }
        }
    }
    tauri::Builder::default()
        .manage(Mutex::new(ScanState {
            progress: ScanProgress {
                is_scanning: false,
                current_category: None,
                completed_categories: 0,
                total_categories: 0,
                scanned_files: 0,
                found_bytes: 0,
                categories: Vec::new(),
            },
        }))
        .manage(SpaceMapState::default())
        .manage(commands::ai::AiState::default())
        .manage(commands::developer::DeveloperState::default())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            commands::ai::get_ai_config,
            commands::ai::disable_ai,
            commands::ai::cancel_ai_analysis,
            commands::ai::test_and_save_ai,
            commands::ai::install_managed_ai,
            commands::ai::get_ai_install_progress,
            commands::ai::cancel_ai_install,
            commands::ai::analyze_ai_files,
            commands::ai::get_ai_conversations,
            commands::ai::clear_ai_conversations,
            commands::developer::start_project_scan,
            commands::developer::get_project_scan,
            commands::developer::cancel_project_scan,
            commands::developer::clean_project_items,
            commands::scanner::scan_system,
            commands::scanner::get_scan_progress,
            commands::scanner::cancel_scan,
            commands::cleaner::clean_items,
            commands::cleaner::clean_categories,
            commands::uninstaller::list_installed_apps,
            commands::uninstaller::inspect_installed_app,
            commands::uninstaller::uninstall_app,
            commands::startup::list_startup_items,
            commands::startup::set_startup_item_enabled,
            commands::startup::open_startup_settings,
            commands::system::get_disk_info,
            commands::system::open_in_finder,
            commands::system::request_permissions,
            commands::space_map::analyze_space_map,
            commands::space_map::get_space_map_progress,
            commands::space_map::cancel_space_map,
            commands::space_map::trash_space_map_entry,
            commands::space_map::choose_space_map_directory,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                app.state::<commands::ai::AiState>().shutdown();
            }
        });
}

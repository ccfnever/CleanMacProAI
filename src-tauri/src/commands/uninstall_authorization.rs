//! One-shot macOS authorization for a selected /Applications bundle only.
//! Never elevate the GUI, user data cleanup, a shell deletion command, or an IPC path.
use super::path_safety::{self, FileIdentity};
use std::{fs, path::Path};

pub const HELPER_FLAG: &str = "--authorized-uninstall-bundle";

pub fn protected_app(path: &Path, bundle_id: &str) -> bool {
    if path.starts_with("/System") || bundle_id == "com.cleanmacproai.desktop" {
        return true;
    }
    #[cfg(target_os = "macos")]
    {
        use std::os::macos::fs::MetadataExt;
        // SF_RESTRICTED from the macOS SDK: SIP-protected, even for administrators.
        if fs::symlink_metadata(path).is_ok_and(|m| m.st_flags() & 0x0008_0000 != 0) {
            return true;
        }
    }
    false
}

#[cfg(target_os = "macos")]
pub fn needs_authorization(path: &Path) -> bool {
    use std::{ffi::CString, os::unix::ffi::OsStrExt};
    let writable = |p: &Path| {
        CString::new(p.as_os_str().as_bytes()).is_ok_and(|p| {
            // access checks ACLs as well as mode bits, without changing anything.
            unsafe { libc::access(p.as_ptr(), libc::W_OK | libc::X_OK) == 0 }
        })
    };
    !path.parent().is_some_and(writable)
        || walkdir::WalkDir::new(path)
            .follow_links(false)
            .into_iter()
            .any(|entry| entry.map_or(true, |e| e.file_type().is_dir() && !writable(e.path())))
}

#[cfg(not(target_os = "macos"))]
pub fn needs_authorization(_: &Path) -> bool {
    false
}

fn validate_authorized_bundle(path: &Path, identity: &FileIdentity) -> Result<(), String> {
    let target = path_safety::validate_delete(path)?;
    if target != path
        || target.parent() != Some(Path::new("/Applications"))
        || target.extension().is_none_or(|ext| ext != "app")
        || !target.is_dir()
    {
        return Err("只能授权处理应用程序文件夹中的单个应用".into());
    }
    identity.verify(&target)?;
    if protected_app(&target, "") {
        return Err("此应用受 macOS 保护，不能卸载".into());
    }
    identity.verify(&target)
}

// This entry is handled before creating Tauri, stores, plugins, or windows.
// No helper service is installed and no password is received or stored by us.
pub fn run_helper(args: &[String]) -> Result<(), String> {
    if args.len() != 4 {
        return Err("授权参数不完整".into());
    }
    #[cfg(unix)]
    if unsafe { libc::geteuid() } != 0 {
        return Err("需要系统管理员授权".into());
    }
    let identity = FileIdentity::from_token(&args[2], &args[3])?;
    remove_authorized_bundle(Path::new(&args[1]), &identity)
}

fn remove_authorized_bundle(path: &Path, identity: &FileIdentity) -> Result<(), String> {
    validate_authorized_bundle(path, identity)?;
    // Inspect unreadable trees only after authorization; never skip this check.
    path_safety::validate_tree(path, |_| false)?;
    identity.verify(path)?;
    fs::remove_dir_all(path).map_err(|error| format!("无法移除应用：{error}"))
}

#[cfg(target_os = "macos")]
fn shell_quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', "'\\''"))
}

#[cfg(target_os = "macos")]
pub fn remove_with_authorization(path: &Path, identity: &FileIdentity) -> Result<(), String> {
    validate_authorized_bundle(path, identity)?;
    let executable = std::env::current_exe().map_err(|_| "无法启动系统授权，请重新打开软件")?;
    let (device, inode) = identity.token();
    let command = [
        executable.to_string_lossy().into_owned(),
        HELPER_FLAG.into(),
        path.to_string_lossy().into_owned(),
        device,
        inode,
    ]
    .iter()
    .map(|arg| shell_quote(arg))
    .collect::<Vec<_>>()
    .join(" ");
    // Pass the command as data in argv. AppleScript's quoted form isn't used for interpolation.
    let script = AUTHORIZATION_SCRIPT;
    let output = std::process::Command::new("/usr/bin/osascript")
        .args(["-e", script, "--", &command])
        .output()
        .map_err(|_| "无法打开系统授权窗口，请重试")?;
    authorization_result(output, path)
}

#[cfg(target_os = "macos")]
const AUTHORIZATION_SCRIPT: &str = "on run argv\ntry\ndo shell script (item 1 of argv) with administrator privileges with prompt \"CleanMacProAI 需要移除你已确认卸载的应用。\"\non error messageText number errorNumber\nif errorNumber is -128 then return \"AUTH_CANCELLED\"\nerror messageText number errorNumber\nend try\nend run";

#[cfg(target_os = "macos")]
fn authorization_result(output: std::process::Output, path: &Path) -> Result<(), String> {
    if String::from_utf8_lossy(&output.stdout).trim() == "AUTH_CANCELLED" {
        return Err("AUTH_CANCELLED".into());
    }
    if !output.status.success() {
        // Internal diagnostics remain out of the user-facing IPC response.
        log::warn!(
            "Authorized uninstall failed: {}",
            String::from_utf8_lossy(&output.stderr)
        );
        return Err("AUTH_FAILED".into());
    }
    if path.exists() {
        return Err("AUTH_FAILED".into());
    }
    Ok(())
}

#[cfg(not(target_os = "macos"))]
pub fn remove_with_authorization(_: &Path, _: &FileIdentity) -> Result<(), String> {
    Err("当前平台不支持系统授权卸载".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn apple_vendor_is_not_system_protection() {
        assert!(!protected_app(
            Path::new("/Applications/GarageBand.app"),
            "com.apple.garageband10"
        ));
        assert!(protected_app(
            Path::new("/System/Applications/Mail.app"),
            "com.apple.mail"
        ));
        assert!(protected_app(
            Path::new("/Applications/CleanMacProAI.app"),
            "com.cleanmacproai.desktop"
        ));
    }
    #[test]
    fn authorization_rejects_other_locations_and_changed_identity() {
        let root =
            std::env::temp_dir().join(format!("authorization-test-{}.app", std::process::id()));
        fs::create_dir_all(&root).unwrap();
        let identity = FileIdentity::capture(&root).unwrap();
        assert!(validate_authorized_bundle(&root, &identity).is_err());
        assert!(validate_authorized_bundle(Path::new("/Applications"), &identity).is_err());
        assert!(run_helper(&[]).is_err());
        fs::remove_dir_all(root).unwrap();
    }
    #[cfg(target_os = "macos")]
    #[test]
    fn command_arguments_cannot_inject_shell_code() {
        let input = "app's $(echo bad) `echo bad`\n应用.app";
        let output = std::process::Command::new("/bin/sh")
            .args(["-c", &format!("printf %s {}", shell_quote(input))])
            .output()
            .unwrap();
        assert_eq!(String::from_utf8(output.stdout).unwrap(), input);
    }
    #[cfg(target_os = "macos")]
    #[test]
    fn authorization_script_compiles_and_cancellation_is_recognized() {
        let compiled = std::env::temp_dir().join(format!(
            "cleanmac-authorization-{}.scpt",
            std::process::id()
        ));
        let result = std::process::Command::new("/usr/bin/osacompile")
            .args(["-o", compiled.to_str().unwrap(), "-e", AUTHORIZATION_SCRIPT])
            .output()
            .unwrap();
        let _ = fs::remove_file(compiled);
        assert!(
            result.status.success(),
            "{}",
            String::from_utf8_lossy(&result.stderr)
        );
        // Execute the same catch block without opening an authentication dialog.
        let cancellation = AUTHORIZATION_SCRIPT.replace(
            "do shell script (item 1 of argv) with administrator privileges with prompt \"CleanMacProAI 需要移除你已确认卸载的应用。\"",
            "error \"User canceled.\" number -128");
        let output = std::process::Command::new("/usr/bin/osascript")
            .args(["-e", &cancellation])
            .output()
            .unwrap();
        assert_eq!(
            authorization_result(output, Path::new("/Applications")),
            Err("AUTH_CANCELLED".into())
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    #[ignore = "creates and removes a disposable fixture in /Applications; never requests authorization"]
    fn authorized_worker_disposable_fixture() {
        let path = std::path::PathBuf::from(format!(
            "/Applications/CleanMacProAI Authorization Test-{}.app",
            std::process::id()
        ));
        assert!(!path.exists());
        fs::create_dir(&path).unwrap();
        let outside = std::env::temp_dir().join(format!(
            "cleanmac-authorization-outside-{}",
            std::process::id()
        ));
        fs::write(&outside, "keep").unwrap();
        fs::write(path.join("fixture"), "disposable").unwrap();
        std::os::unix::fs::symlink(&outside, path.join("link")).unwrap();
        let identity = FileIdentity::capture(&path).unwrap();
        let (device, inode) = identity.token();
        assert!(FileIdentity::from_token("bad", &inode).is_err());
        let reconstructed = FileIdentity::from_token(&device, &inode).unwrap();
        assert_eq!(identity, reconstructed);
        let replacement = path.with_extension("old-app");
        fs::rename(&path, &replacement).unwrap();
        fs::create_dir(&path).unwrap();
        assert!(remove_authorized_bundle(&path, &identity).is_err());
        fs::remove_dir(&path).unwrap();
        fs::rename(&replacement, &path).unwrap();
        if unsafe { libc::geteuid() } != 0 {
            assert!(run_helper(&[
                HELPER_FLAG.into(),
                path.to_string_lossy().into_owned(),
                device,
                inode
            ])
            .is_err());
            assert!(path.exists());
        }
        remove_authorized_bundle(&path, &reconstructed).unwrap();
        assert!(!path.exists());
        assert_eq!(fs::read_to_string(&outside).unwrap(), "keep");
        fs::remove_file(outside).unwrap();
    }
    #[cfg(target_os = "macos")]
    #[test]
    fn failed_authorization_and_remaining_bundle_are_not_reported_as_success() {
        let fail = std::process::Command::new("/usr/bin/false")
            .output()
            .unwrap();
        assert_eq!(
            authorization_result(fail, Path::new("/Applications")),
            Err("AUTH_FAILED".into())
        );
        let success_but_not_removed = std::process::Command::new("/usr/bin/true")
            .output()
            .unwrap();
        assert_eq!(
            authorization_result(success_but_not_removed, Path::new("/Applications")),
            Err("AUTH_FAILED".into())
        );
    }
}

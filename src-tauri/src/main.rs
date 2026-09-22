// EE 390 IDE — desktop shell around the course's 8051 assembler and simulator.
//
// The assembler and processor model live in the web UI (ui/engines/*.js) and are the
// same files the course website uses, so both stay verified by one set of tests.
// Rust handles what a browser cannot: the file system and the serial port.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use serde::Serialize;
use tauri::Manager;

#[derive(Serialize)]
struct PortInfo {
    name: String,
    description: String,
    likely_board: bool,
}

/// Everything SDCC produced, read back so the UI never touches the build directory.
#[derive(Serialize)]
struct CompileResult {
    ok: bool,
    /// SDCC's diagnostics. Errors go to stderr, the odd note to stdout.
    stdout: String,
    stderr: String,
    /// Intel HEX, fed straight to EE390Emu.loadHex(). None if the build failed.
    ihx: Option<String>,
    /// Listing with `;file.c:NN:` markers against each address — the line map.
    rst: Option<String>,
    /// Linker map: every global's area and address.
    map: Option<String>,
    /// Memory-usage summary shown to the student.
    mem: Option<String>,
}

/// Assembly files written in MIDE-51 are often Windows-1252, not UTF-8.
/// Decode as UTF-8 when we can, and fall back to latin-1 so no byte is lost.
fn decode_text(bytes: Vec<u8>) -> String {
    match String::from_utf8(bytes) {
        Ok(s) => s,
        Err(e) => e.into_bytes().iter().map(|&b| b as char).collect(),
    }
}

#[tauri::command]
fn read_text_file(path: String) -> Result<String, String> {
    fs::read(&path)
        .map(decode_text)
        .map_err(|e| format!("could not open {}: {}", path, e))
}

#[tauri::command]
fn write_text_file(path: String, contents: String) -> Result<(), String> {
    if let Some(dir) = Path::new(&path).parent() {
        if !dir.as_os_str().is_empty() && !dir.exists() {
            fs::create_dir_all(dir).map_err(|e| format!("could not create {}: {}", dir.display(), e))?;
        }
    }
    fs::write(&path, contents).map_err(|e| format!("could not save {}: {}", path, e))
}

/// Serial ports, with the USB-to-serial chips used on these boards flagged.
#[tauri::command]
fn list_serial_ports() -> Result<Vec<PortInfo>, String> {
    let ports = serialport::available_ports().map_err(|e| format!("could not list serial ports: {}", e))?;
    let mut out = Vec::new();
    for p in ports {
        let (description, likely_board) = match &p.port_type {
            serialport::SerialPortType::UsbPort(info) => {
                let product = info.product.clone().unwrap_or_default();
                // CH340 = 1a86:7523, CP2102 = 10c4:ea60, FT232 = 0403:6001, PL2303 = 067b:2303
                let known = matches!(
                    (info.vid, info.pid),
                    (0x1a86, 0x7523) | (0x1a86, 0x5523) | (0x10c4, 0xea60) | (0x0403, 0x6001) | (0x067b, 0x2303)
                );
                let label = if product.is_empty() {
                    format!("USB {:04x}:{:04x}", info.vid, info.pid)
                } else {
                    product
                };
                (label, known)
            }
            serialport::SerialPortType::BluetoothPort => ("Bluetooth".to_string(), false),
            serialport::SerialPortType::PciPort => ("PCI".to_string(), false),
            serialport::SerialPortType::Unknown => ("serial port".to_string(), false),
        };
        out.push(PortInfo {
            name: p.port_name,
            description,
            likely_board,
        });
    }
    Ok(out)
}

/// Version string shown in the About box, so a student can tell us what they are running.
#[tauri::command]
fn app_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

/// Drop Windows' `\\?\` verbatim prefix from a path.
///
/// Tauri's resource resolver canonicalises, which on Windows yields `\\?\C:\...`.
/// That prefix turns off path normalisation for every program that receives it,
/// and sdcc builds the paths to its own sdcpp and cc1 as `bin\..\libexec\...`.
/// The `..` is then never resolved, so sdcc dies with "The system cannot find the
/// path specified" before it compiles anything. Passing a plain path avoids it.
fn plain(path: PathBuf) -> PathBuf {
    match path.to_str() {
        // \\?\UNC\server\share has no plain equivalent, so leave it alone.
        Some(s) => match s.strip_prefix(r"\\?\") {
            Some(rest) if !rest.starts_with("UNC\\") => PathBuf::from(rest),
            _ => path,
        },
        None => path,
    }
}

/// The bundled SDCC, staged by scripts/stage_sdcc.py.
///
/// sdcc locates its own headers and libraries relative to the binary
/// (bin/../include, bin/../lib/small), so the trimmed tree keeps that layout and
/// needs no -I or -L. In a dev run the resource directory is the crate's own
/// resources/, which `resolve` does not cover, hence the fallback.
fn sdcc_binary(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let exe = if cfg!(windows) { "sdcc.exe" } else { "sdcc" };
    let mut tried = Vec::new();

    if let Ok(dir) = app.path().resolve("resources/sdcc", tauri::path::BaseDirectory::Resource) {
        let path = plain(dir).join("bin").join(exe);
        if path.exists() {
            return Ok(path);
        }
        tried.push(path);
    }

    let local = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("resources/sdcc/bin")
        .join(exe);
    if local.exists() {
        return Ok(local);
    }
    tried.push(local);

    Err(format!(
        "the C compiler is missing from this build (looked in {}).\n\
         Run: python scripts/stage_sdcc.py",
        tried.iter().map(|p| p.display().to_string()).collect::<Vec<_>>().join(", ")
    ))
}

/// Compile one C file with SDCC and hand back the HEX and the listings.
///
/// The build happens in a scratch directory rather than beside the student's file:
/// SDCC drops nine artifacts per build (.rel, .lst, .sym, .asm, .lk, .mem, .map,
/// .rst, .ihx) and littering their folder with those is what `build.bat` does today.
///
/// The command line is deliberately the course's own -- `sdcc -mmcs51 name.c` --
/// so the bytes produced here match what the instructor tools verified. In
/// particular there is no `--debug`: the `.rst` listing carries the C line markers
/// the debugger needs, and adding debug records would diverge from the reference
/// builds for no gain.
#[tauri::command]
fn compile_c(app: tauri::AppHandle, name: String, source: String) -> Result<CompileResult, String> {
    run_sdcc(&sdcc_binary(&app)?, &name, &source)
}

/// The part of `compile_c` that does not need a running app, so it can be tested.
fn run_sdcc(sdcc: &Path, name: &str, source: &str) -> Result<CompileResult, String> {
    // One scratch directory per stem, emptied each time so a failed build cannot
    // leave a stale .ihx behind for the next one to pick up and run.
    let stem = Path::new(&name)
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .filter(|s| !s.is_empty() && s.chars().all(|c| c.is_alphanumeric() || c == '_' || c == '-'))
        .unwrap_or_else(|| "program".to_string());
    let dir = std::env::temp_dir().join("ee390-ide-build").join(&stem);
    if dir.exists() {
        fs::remove_dir_all(&dir).map_err(|e| format!("could not clear {}: {}", dir.display(), e))?;
    }
    fs::create_dir_all(&dir).map_err(|e| format!("could not create {}: {}", dir.display(), e))?;

    let csrc = dir.join(format!("{}.c", stem));
    fs::write(&csrc, source).map_err(|e| format!("could not write {}: {}", csrc.display(), e))?;

    let out = Command::new(sdcc)
        .arg("-mmcs51")
        .arg(format!("{}.c", stem))
        .current_dir(&dir)
        .output()
        .map_err(|e| format!("could not run {}: {}", sdcc.display(), e))?;

    let read = |ext: &str| fs::read_to_string(dir.join(format!("{}.{}", stem, ext))).ok();
    let ihx = read("ihx");

    let _ = fs::write(dir.join("build.log"), format!(
        "sdcc: {}\ncwd: {}\nstatus: {:?}\n--- stderr ---\n{}\n--- stdout ---\n{}\n",
        sdcc.display(), dir.display(), out.status.code(),
        String::from_utf8_lossy(&out.stderr), String::from_utf8_lossy(&out.stdout)));

    Ok(CompileResult {
        // SDCC can exit 0 having written no HEX, so trust the artifact over the code.
        ok: out.status.success() && ihx.is_some(),
        stdout: String::from_utf8_lossy(&out.stdout).into_owned(),
        stderr: String::from_utf8_lossy(&out.stderr).into_owned(),
        ihx,
        rst: read("rst"),
        map: read("map"),
        mem: read("mem"),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The staged compiler, or None when nobody has run scripts/stage_sdcc.py yet.
    fn staged() -> Option<PathBuf> {
        let exe = if cfg!(windows) { "sdcc.exe" } else { "sdcc" };
        let p = Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/sdcc/bin").join(exe);
        p.exists().then_some(p)
    }

    const BLINK: &str = r#"
#include <8052.h>
#define LED1 P2_0
void main(void) { while (1) { LED1 = !LED1; } }
"#;

    #[test]
    fn compiles_a_good_program() {
        let Some(sdcc) = staged() else { return };
        let r = run_sdcc(&sdcc, "blink.c", BLINK).expect("sdcc should run");
        assert!(r.ok, "expected success, stderr was: {}", r.stderr);
        let ihx = r.ihx.expect("a .ihx");
        assert!(ihx.starts_with(':'), "not Intel HEX: {:.40}", ihx);
        assert!(ihx.trim_end().ends_with(":00000001FF"), "missing end record");
        // The listings the debugger and Mini Project 3 both need.
        assert!(r.rst.unwrap_or_default().contains("blink.c:"), "no C line markers in .rst");
        assert!(r.map.unwrap_or_default().contains("DSEG"), "no areas in .map");
        assert!(r.mem.is_some(), "no .mem summary");
    }

    #[test]
    fn reports_a_compile_error() {
        let Some(sdcc) = staged() else { return };
        let r = run_sdcc(&sdcc, "bad.c", "void main(void) { not_a_function(); }").unwrap();
        assert!(!r.ok, "a call to an undeclared function should fail the build");
        assert!(r.stderr.contains("bad.c:1:"), "error should name the line: {}", r.stderr);
    }

    /// Two builds of different programs must not see each other's output.
    #[test]
    fn a_failed_build_leaves_no_stale_hex() {
        let Some(sdcc) = staged() else { return };
        assert!(run_sdcc(&sdcc, "reuse.c", BLINK).unwrap().ok);
        let second = run_sdcc(&sdcc, "reuse.c", "void main(void) { syntax ^^ error; }").unwrap();
        assert!(!second.ok, "the second build should fail");
        assert!(second.ihx.is_none(), "the first build's .ihx was still there");
    }

    /// sdcc derives its own sdcpp/cc1 paths as `bin\..\libexec\...`, and Windows
    /// leaves `..` unresolved inside a `\\?\` path, so the prefix has to come off.
    #[test]
    fn verbatim_prefix_is_stripped() {
        assert_eq!(plain(PathBuf::from(r"\\?\C:\a\b")), PathBuf::from(r"C:\a\b"));
        // A UNC verbatim path has no plain form; it must survive untouched.
        let unc = PathBuf::from(r"\\?\UNC\server\share");
        assert_eq!(plain(unc.clone()), unc);
        let ordinary = PathBuf::from(r"C:\already\plain");
        assert_eq!(plain(ordinary.clone()), ordinary);
    }

    /// The real thing: a compiler reached through a verbatim path must still build.
    #[test]
    fn compiles_through_a_verbatim_path() {
        let Some(sdcc) = staged() else { return };
        let verbatim = PathBuf::from(format!(r"\\?\{}", sdcc.display()));
        let r = run_sdcc(&plain(verbatim), "viaverbatim.c", BLINK).expect("sdcc should run");
        assert!(r.ok, "stderr was: {}", r.stderr);
    }

    /// A name that is a path, or has odd characters, must not escape the build directory.
    #[test]
    fn odd_names_are_contained() {
        let Some(sdcc) = staged() else { return };
        let r = run_sdcc(&sdcc, "../../etc/pass wd.c", BLINK).expect("should still run");
        assert!(r.ok, "expected the fallback name to build, stderr: {}", r.stderr);
    }
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            read_text_file,
            write_text_file,
            list_serial_ports,
            app_version,
            compile_c
        ])
        .run(tauri::generate_context!())
        .expect("error while running the EE 390 IDE");
}

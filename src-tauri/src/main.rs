// 8051 IDE — desktop shell around the course's 8051 assembler and simulator.
//
// The assembler and processor model live in the web UI (ui/engines/*.js) and are the
// same files the course website uses, so both stay verified by one set of tests.
// Rust handles what a browser cannot: the file system and the serial port.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use tauri::{Emitter, Manager};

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
/// (bin/../include on Windows, bin/../share/sdcc/include on Linux and macOS),
/// so the trimmed tree keeps whichever layout it came with and needs no -I or -L. In a dev run the resource directory is the crate's own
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
///
/// Async for the same reason as `flash_board`: a plain `fn` command runs on the main
/// thread, so the window froze (and "Compiling…" never painted) for the whole build.
#[tauri::command]
async fn compile_c(app: tauri::AppHandle, name: String, source: String) -> Result<CompileResult, String> {
    let sdcc = sdcc_binary(&app)?;
    tauri::async_runtime::spawn_blocking(move || run_sdcc(&sdcc, &name, &source))
        .await
        .map_err(|e| format!("the compiler thread failed: {}", e))?
}

/// Builds share one scratch directory per stem, so two at once (a double click on
/// Compile, or Run pressed while a build is still going) would empty each other's
/// directory mid-build. They take turns instead.
static BUILD_LOCK: Mutex<()> = Mutex::new(());

/// The file stem SDCC is given. Restricted to ASCII letters, digits, '_' and '-',
/// and never starting with '-':
/// - sdcc.exe takes its arguments through the ANSI code page, so a non-ASCII name
///   (an Arabic file name, say) reaches it as `?` and the build fails;
/// - a name starting with '-' would be read as an option, not a file.
fn build_stem(name: &str) -> String {
    // Either separator, on every system: a Windows path read on macOS or Linux would
    // otherwise be one long name full of backslashes.
    let base = name.rsplit(|c| c == '/' || c == '\\').next().unwrap_or(name);
    Path::new(base)
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .filter(|s| {
            !s.is_empty()
                && !s.starts_with('-')
                && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
        })
        .unwrap_or_else(|| "program".to_string())
}

/// The part of `compile_c` that does not need a running app, so it can be tested.
fn run_sdcc(sdcc: &Path, name: &str, source: &str) -> Result<CompileResult, String> {
    let _turn = BUILD_LOCK.lock().unwrap_or_else(|e| e.into_inner());

    // One scratch directory per stem, emptied each time so a failed build cannot
    // leave a stale .ihx behind for the next one to pick up and run.
    let stem = build_stem(name);
    let dir = std::env::temp_dir().join("ee390-ide-build").join(&stem);
    if dir.exists() {
        fs::remove_dir_all(&dir).map_err(|e| format!("could not clear {}: {}", dir.display(), e))?;
    }
    fs::create_dir_all(&dir).map_err(|e| format!("could not create {}: {}", dir.display(), e))?;

    let csrc = dir.join(format!("{}.c", stem));
    fs::write(&csrc, source).map_err(|e| format!("could not write {}: {}", csrc.display(), e))?;

    let mut cmd = Command::new(sdcc);
    cmd.arg("-mmcs51")
        .arg(format!("{}.c", stem))
        .current_dir(&dir)
        .stdin(Stdio::null());
    // sdcc and the sdcpp/cc1/sdas8051/sdld it starts are console programs; from the
    // windowless release build each compile would otherwise flash a terminal.
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let out = cmd.output().map_err(|e| format!("could not run {}: {}", sdcc.display(), e))?;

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

/// How flashing ended, for the toolbar to report once stcgal exits. Progress arrives
/// separately and live as `flash-progress` events; `output` is the same text kept whole.
#[derive(Serialize)]
struct FlashResult {
    ok: bool,
    /// "done", "failed", "cancelled" or "timed out".
    outcome: String,
    output: String,
    /// Full timestamped log of the run, kept for when a student asks for help.
    log: String,
    seconds: f64,
}

/// One piece of stcgal output. `done` is false for a line still being written:
/// stcgal prints "Waiting for MCU, please cycle power: " with no newline and only
/// finishes the line once the board answers, so waiting for '\n' would hide the one
/// prompt the student has to act on.
#[derive(Serialize, Clone)]
struct FlashProgress {
    text: String,
    done: bool,
}

/// The stcgal run in progress, so Cancel can stop it from another command.
#[derive(Default, Clone)]
struct FlashState {
    child: Arc<Mutex<Option<Child>>>,
    cancelled: Arc<AtomicBool>,
}

/// stcgal retries forever while waiting for a power cycle. Long enough for a student to
/// find the switch; short enough that a forgotten flash does not hold the port all day.
const FLASH_TIMEOUT: Duration = Duration::from_secs(90);

/// Windows' CREATE_NO_WINDOW: stcgal is a console program, and without this every
/// flash pops up an empty terminal next to the IDE.
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// The bundled stcgal, staged by scripts/stage_stcgal.py, resolved the same way as
/// [`sdcc_binary`] (and needing the same Windows verbatim-path fix).
fn stcgal_binary(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let exe = if cfg!(windows) { "stcgal.exe" } else { "stcgal" };
    let mut tried = Vec::new();

    if let Ok(dir) = app.path().resolve("resources/stcgal", tauri::path::BaseDirectory::Resource) {
        let path = plain(dir).join(exe);
        if path.exists() {
            return Ok(path);
        }
        tried.push(path);
    }

    let local = Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/stcgal").join(exe);
    if local.exists() {
        return Ok(local);
    }
    tried.push(local);

    Err(format!(
        "the board programmer is missing from this build (looked in {}).\n\
         Run: python scripts/stage_stcgal.py",
        tried.iter().map(|p| p.display().to_string()).collect::<Vec<_>>().join(", ")
    ))
}

/// Forward a child's output over `tx` as it arrives. '\r' ends a line like '\n' does,
/// because tqdm's progress bar redraws with carriage returns; and whatever is left of
/// an unfinished line after each read is sent too, marked not done (see FlashProgress).
///
/// Bytes map one-to-one to `char`, the latin-1 fallback [`decode_text`] also uses:
/// stcgal's output is ASCII, and this can never stall on invalid UTF-8 mid-line.
fn stream_lines(mut stream: Box<dyn Read + Send>, tx: mpsc::Sender<(String, bool)>) {
    let mut buf = [0u8; 256];
    let mut line = String::new();
    loop {
        match stream.read(&mut buf) {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                for &b in &buf[..n] {
                    if b == b'\n' || b == b'\r' {
                        if !line.is_empty() {
                            let _ = tx.send((std::mem::take(&mut line), true));
                        }
                    } else {
                        line.push(b as char);
                    }
                }
                if !line.is_empty() {
                    let _ = tx.send((line.clone(), false));
                }
            }
        }
    }
    if !line.is_empty() {
        let _ = tx.send((line, true));
    }
}

/// Program a board with the bundled stcgal, the tool instructor/board-tests/flash.ps1
/// already verified on this board, with the same command line.
///
/// Async so it runs off the UI thread: a plain `fn` command runs on the main thread,
/// which froze the window for as long as stcgal waited for a power cycle.
#[tauri::command]
async fn flash_board(
    app: tauri::AppHandle,
    state: tauri::State<'_, FlashState>,
    port: String,
    baud: u32,
    hex: String,
) -> Result<FlashResult, String> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || run_flash(&app, &state, &port, baud, &hex))
        .await
        .map_err(|e| format!("the flashing thread failed: {}", e))?
}

/// Stop a flash in progress. Returns whether there was one to stop.
#[tauri::command]
fn cancel_flash(state: tauri::State<'_, FlashState>) -> bool {
    let mut slot = state.child.lock().unwrap_or_else(|e| e.into_inner());
    match slot.as_mut() {
        Some(child) => {
            state.cancelled.store(true, Ordering::SeqCst);
            child.kill().is_ok()
        }
        None => false,
    }
}

fn run_flash(app: &tauri::AppHandle, state: &FlashState, port: &str, baud: u32, hex: &str) -> Result<FlashResult, String> {
    let stcgal = stcgal_binary(app)?;
    let events = app.clone();
    flash_with(&stcgal, move |p| { let _ = events.emit("flash-progress", p); }, state, port, baud, hex, FLASH_TIMEOUT)
}

/// The part of flashing that needs no running app, so it can be tested.
fn flash_with(
    stcgal: &Path,
    emit: impl Fn(FlashProgress) + Send + 'static,
    state: &FlashState,
    port: &str,
    baud: u32,
    hex: &str,
    timeout: Duration,
) -> Result<FlashResult, String> {

    // Held from the check to the insert, so two clicks cannot start two stcgals on one port.
    let mut slot = state.child.lock().unwrap_or_else(|e| e.into_inner());
    if slot.is_some() {
        return Err("the board is already being flashed".into());
    }

    let dir = std::env::temp_dir().join("ee390-ide-flash");
    fs::create_dir_all(&dir).map_err(|e| format!("could not create {}: {}", dir.display(), e))?;
    let hex_path = dir.join("program.hex");
    fs::write(&hex_path, hex).map_err(|e| format!("could not write {}: {}", hex_path.display(), e))?;
    let log_path = dir.join("flash.log");
    let mut log = fs::File::create(&log_path)
        .map_err(|e| format!("could not create {}: {}", log_path.display(), e))?;
    let unix = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let _ = writeln!(log, "8051 IDE flash log\nstarted: unix time {}\nstcgal: {}\nport: {}  baud: {}\nhex: {}\n---",
        unix, stcgal.display(), port, baud, hex_path.display());

    let mut cmd = Command::new(stcgal);
    cmd.args(["-P", "auto", "-p", port, "-b", &baud.to_string(), "-o", "cpu_6t_enabled=false"])
        .arg(&hex_path)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let mut child = cmd.spawn().map_err(|e| format!("could not run {}: {}", stcgal.display(), e))?;

    let (tx, rx) = mpsc::channel::<(String, bool)>();
    let mut readers = Vec::new();
    for stream in [
        child.stdout.take().map(|s| Box::new(s) as Box<dyn Read + Send>),
        child.stderr.take().map(|s| Box::new(s) as Box<dyn Read + Send>),
    ]
    .into_iter()
    .flatten()
    {
        let tx = tx.clone();
        readers.push(thread::spawn(move || stream_lines(stream, tx)));
    }
    drop(tx);

    state.cancelled.store(false, Ordering::SeqCst);
    *slot = Some(child);
    drop(slot);

    let t0 = Instant::now();
    let collector = thread::spawn(move || {
        let mut all = String::new();
        for (text, done) in rx {
            emit(FlashProgress { text: text.clone(), done });
            if done {
                let _ = writeln!(log, "[{:6.2}s] {}", t0.elapsed().as_secs_f64(), text);
                all.push_str(&text);
                all.push('\n');
            }
        }
        (all, log)
    });

    // Poll rather than wait(), so Cancel and the timeout can reach the child meanwhile.
    let mut timed_out = false;
    let status = loop {
        {
            let mut slot = state.child.lock().unwrap_or_else(|e| e.into_inner());
            let child = slot.as_mut().expect("the child stays in the slot until this loop takes it");
            match child.try_wait() {
                Ok(Some(status)) => {
                    slot.take();
                    break Ok(status);
                }
                Ok(None) if !timed_out && t0.elapsed() > timeout => {
                    timed_out = true;
                    let _ = child.kill();
                }
                Ok(None) => {}
                Err(e) => {
                    let _ = child.kill();
                    slot.take();
                    break Err(format!("lost track of stcgal: {}", e));
                }
            }
        }
        thread::sleep(Duration::from_millis(100));
    };

    for r in readers {
        let _ = r.join();
    }
    let (output, mut log) = collector.join().map_err(|_| "the output reader crashed".to_string())?;
    let status = status?;
    let seconds = t0.elapsed().as_secs_f64();
    let cancelled = state.cancelled.swap(false, Ordering::SeqCst);
    let (ok, outcome) = if status.success() {
        (true, "done")
    } else if cancelled {
        (false, "cancelled")
    } else if timed_out {
        (false, "timed out")
    } else {
        (false, "failed")
    };
    let _ = writeln!(log, "---\n{} after {:.1} s, exit status {:?}", outcome, seconds, status.code());

    Ok(FlashResult {
        ok,
        outcome: outcome.to_string(),
        output,
        log: log_path.display().to_string(),
        seconds,
    })
}

/// The serial monitor's connection to a real board: one port at a time, read on its
/// own thread and forwarded to the page as `serial-data` events.
#[derive(Default)]
struct SerialMonitor {
    open: Mutex<Option<OpenPort>>,
}

struct OpenPort {
    name: String,
    writer: Box<dyn serialport::SerialPort>,
    stop: Arc<AtomicBool>,
    reader: Option<thread::JoinHandle<()>>,
}

impl OpenPort {
    /// Stop the reader and wait for it, so the port is really free when this returns:
    /// stcgal opens it straight after, and Windows refuses a port that is still held.
    fn close(mut self) {
        self.stop.store(true, Ordering::SeqCst);
        if let Some(r) = self.reader.take() {
            let _ = r.join();
        }
    }
}

#[derive(Serialize, Clone)]
struct SerialData {
    port: String,
    bytes: Vec<u8>,
}

#[derive(Serialize, Clone)]
struct SerialClosed {
    port: String,
    reason: String,
}

/// How long a read waits before checking whether the monitor was closed.
const SERIAL_POLL: Duration = Duration::from_millis(40);

#[tauri::command]
fn serial_open(app: tauri::AppHandle, state: tauri::State<'_, SerialMonitor>, port: String, baud: u32) -> Result<(), String> {
    let mut slot = state.open.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(old) = slot.take() {
        old.close();
    }
    let writer = serialport::new(&port, baud)
        .timeout(SERIAL_POLL)
        .open()
        .map_err(|e| format!("could not open {}: {}", port, e))?;
    let mut reader = writer.try_clone().map_err(|e| format!("could not read {}: {}", port, e))?;
    let stop = Arc::new(AtomicBool::new(false));
    let (halt, name) = (stop.clone(), port.clone());
    let handle = thread::spawn(move || {
        let mut buf = [0u8; 1024];
        while !halt.load(Ordering::SeqCst) {
            match reader.read(&mut buf) {
                Ok(0) => {}
                Ok(n) => {
                    let _ = app.emit("serial-data", SerialData { port: name.clone(), bytes: buf[..n].to_vec() });
                }
                Err(e) if e.kind() == std::io::ErrorKind::TimedOut => {}
                Err(e) => {
                    // Unplugged, usually. Tell the page unless it asked for the close itself.
                    if !halt.load(Ordering::SeqCst) {
                        let _ = app.emit("serial-closed", SerialClosed { port: name.clone(), reason: e.to_string() });
                    }
                    break;
                }
            }
        }
    });
    *slot = Some(OpenPort { name: port, writer, stop, reader: Some(handle) });
    Ok(())
}

#[tauri::command]
fn serial_write(state: tauri::State<'_, SerialMonitor>, bytes: Vec<u8>) -> Result<(), String> {
    let mut slot = state.open.lock().unwrap_or_else(|e| e.into_inner());
    let open = slot.as_mut().ok_or("the serial monitor is not connected")?;
    open.writer
        .write_all(&bytes)
        .and_then(|_| open.writer.flush())
        .map_err(|e| format!("could not write to {}: {}", open.name, e))
}

/// Returns whether a port was open.
#[tauri::command]
fn serial_close(state: tauri::State<'_, SerialMonitor>) -> bool {
    let taken = state.open.lock().unwrap_or_else(|e| e.into_inner()).take();
    match taken {
        Some(open) => {
            open.close();
            true
        }
        None => false,
    }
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

    /// stcgal's prompt and tqdm's bar redraw with '\r'; each must arrive as its own line.
    #[test]
    fn progress_splits_on_carriage_returns() {
        let (tx, rx) = mpsc::channel();
        let input = b"Waiting for MCU, please cycle power: done\r\n10%\r50%\r100%\nfinal".to_vec();
        stream_lines(Box::new(std::io::Cursor::new(input)), tx);
        let got: Vec<String> = rx.iter().filter(|(_, done)| *done).map(|(t, _)| t).collect();
        assert_eq!(got, ["Waiting for MCU, please cycle power: done", "10%", "50%", "100%", "final"]);
    }

    /// The staged stcgal, or None when nobody has run scripts/stage_stcgal.py yet.
    fn staged_stcgal() -> Option<PathBuf> {
        let exe = if cfg!(windows) { "stcgal.exe" } else { "stcgal" };
        let p = Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/stcgal").join(exe);
        p.exists().then_some(p)
    }

    /// No board on the port: the real stcgal must fail fast, not hang, and leave a log.
    #[test]
    fn a_missing_port_fails_fast_with_a_log() {
        let Some(stcgal) = staged_stcgal() else { return };
        let state = FlashState::default();
        let seen = Arc::new(Mutex::new(Vec::new()));
        let sink = seen.clone();
        let started = Instant::now();
        let r = flash_with(&stcgal, move |p| sink.lock().unwrap().push(p.text), &state,
            "COM199", 115200, ":00000001FF\n", Duration::from_secs(30)).expect("stcgal should run");
        assert!(started.elapsed() < Duration::from_secs(10), "took {:?}", started.elapsed());
        assert!(!r.ok);
        assert_eq!(r.outcome, "failed");
        assert!(r.output.contains("COM199"), "stcgal's error should name the port: {}", r.output);
        assert!(!seen.lock().unwrap().is_empty(), "no progress was forwarded");
        let log = fs::read_to_string(&r.log).expect("a log file");
        assert!(log.contains("port: COM199") && log.contains("failed after"), "log was: {}", log);
        assert!(state.child.lock().unwrap().is_none(), "the finished run must free the slot");
    }

    /// stcgal leaves its prompt unfinished while it waits; it must still reach the student.
    #[test]
    fn unfinished_prompt_is_forwarded() {
        let (tx, rx) = mpsc::channel();
        let input = b"Waiting for MCU, please cycle power: ".to_vec();
        stream_lines(Box::new(std::io::Cursor::new(input)), tx);
        let first = rx.iter().next().expect("something sent");
        assert_eq!(first, ("Waiting for MCU, please cycle power: ".to_string(), false));
    }

    /// The standard headers need include/asm/mcs51/features.h, which an early staging
    /// script left out: every program using printf or memcpy failed to compile.
    #[test]
    fn standard_headers_compile() {
        let Some(sdcc) = staged() else { return };
        let src = "#include <8052.h>\n#include <stdio.h>\n#include <string.h>\n#include <stdlib.h>\n\
                   int putchar(int c) { SBUF = c; while (!TI); TI = 0; return c; }\n\
                   void main(void) { char b[4]; memset(b, 0, 4); printf_tiny(\"%d\", abs(-4)); }\n";
        let r = run_sdcc(&sdcc, "stdlib.c", src).expect("sdcc should run");
        assert!(r.ok, "stderr was: {}", r.stderr);
    }

    /// Names sdcc cannot take as given fall back to "program"; ordinary ones are kept.
    #[test]
    fn stems_sdcc_can_take() {
        assert_eq!(build_stem("blink.c"), "blink");
        assert_eq!(build_stem(r"C:\labs\lab_2-a.c"), "lab_2-a");
        assert_eq!(build_stem("تجربة.c"), "program", "non-ASCII reaches sdcc.exe as '?'");
        assert_eq!(build_stem("--version.c"), "program", "would be read as an option");
        assert_eq!(build_stem("pass wd.c"), "program");
        assert_eq!(build_stem(""), "program");
    }

    /// Two builds at once must not clear each other's scratch directory.
    #[test]
    fn concurrent_builds_take_turns() {
        let Some(sdcc) = staged() else { return };
        let runs: Vec<_> = (0..4)
            .map(|_| {
                let sdcc = sdcc.clone();
                thread::spawn(move || run_sdcc(&sdcc, "together.c", BLINK).unwrap())
            })
            .collect();
        for r in runs {
            let r = r.join().unwrap();
            assert!(r.ok, "stderr was: {}", r.stderr);
        }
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
        .manage(FlashState::default())
        .manage(SerialMonitor::default())
        .invoke_handler(tauri::generate_handler![
            serial_open,
            serial_write,
            serial_close,
            read_text_file,
            write_text_file,
            list_serial_ports,
            app_version,
            compile_c,
            flash_board,
            cancel_flash
        ])
        .run(tauri::generate_context!())
        .expect("error while running the 8051 IDE");
}

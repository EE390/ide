// EE 390 IDE — desktop shell around the course's 8051 assembler and simulator.
//
// The assembler and processor model live in the web UI (ui/engines/*.js) and are the
// same files the course website uses, so both stay verified by one set of tests.
// Rust handles what a browser cannot: the file system and the serial port.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs;
use std::path::Path;

use serde::Serialize;

#[derive(Serialize)]
struct PortInfo {
    name: String,
    description: String,
    likely_board: bool,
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

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            read_text_file,
            write_text_file,
            list_serial_ports,
            app_version
        ])
        .run(tauri::generate_context!())
        .expect("error while running the EE 390 IDE");
}

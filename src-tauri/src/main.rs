// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    #[cfg(target_os = "linux")]
    {
        // Kylin Wayland / older WebKitGTK blank-screen workaround
        if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
            std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
        }
    }

    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            evoqa_desktop_lib::qa_health_check
        ])
        .build(tauri::generate_context!())
        .expect("error while building EvoQA Desktop")
        .run(|_app_handle, event| {
            if let tauri::RunEvent::ExitRequested { .. } = event {
                // Step 2/3: gracefully stop managed browser-driver sidecar process group
            }
        });
}

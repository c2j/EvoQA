pub type Result<T> = std::result::Result<T, anyhow::Error>;

pub mod commands {
    #[tauri::command]
    pub fn qa_health_check() -> std::result::Result<String, String> {
        Ok("evoqa-desktop-ready".to_string())
    }
}

pub use commands::qa_health_check;

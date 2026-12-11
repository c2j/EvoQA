pub type Result<T> = std::result::Result<T, anyhow::Error>;

#[tauri::command]
pub fn qa_health_check() -> std::result::Result<String, String> {
    Ok("evoqa-desktop-ready".to_string())
}

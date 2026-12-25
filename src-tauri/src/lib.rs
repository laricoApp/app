/// Sanitize user input and return a Rust Hello World greeting for LaricoApp.
#[tauri::command]
fn hello_world(name: &str) -> String {
    let trimmed = name.trim();
    let safe_name: String = if trimmed.is_empty() {
        "LaricoApp".to_string()
    } else {
        trimmed.chars().take(64).collect()
    };

    format!("Hello, {safe_name}! Desde Rust + Tauri 2 (larico.app)")
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![hello_world])
        .run(tauri::generate_context!())
        .expect("error while running LaricoApp");
}

#[cfg(test)]
mod tests {
    use super::hello_world;

    #[test]
    fn hello_world_defaults_when_empty() {
        assert_eq!(
            hello_world("   "),
            "Hello, LaricoApp! Desde Rust + Tauri 2 (larico.app)"
        );
    }

    #[test]
    fn hello_world_formats_and_truncates_input() {
        assert_eq!(
            hello_world(" Mundo "),
            "Hello, Mundo! Desde Rust + Tauri 2 (larico.app)"
        );
        let long_input = "a".repeat(100);
        let result = hello_world(&long_input);
        assert!(result.contains(&"a".repeat(64)));
        assert!(!result.contains(&"a".repeat(65)));
    }
}

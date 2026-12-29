use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};

use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use pbkdf2::pbkdf2_hmac;
use rand::RngCore;
use rustls::ClientConfig;
use serde::{Deserialize, Serialize};
use sha2::Sha256;
use tauri::{Emitter, LogicalPosition, LogicalSize, Manager, WebviewBuilder, WebviewUrl};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio_postgres::{Client, NoTls};
use tokio_postgres_rustls::MakeRustlsConnect;

const VAULT_PBKDF2_ITERATIONS: u32 = 320_000;

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StorageStatusInfo {
    connected: bool,
    provider: String,
    location: String,
    used_bytes: Option<u64>,
    total_bytes: Option<u64>,
    available_bytes: Option<u64>,
    detail: String,
}

#[derive(Debug, Serialize, Deserialize)]
struct EncryptedVaultEnvelope {
    version: u8,
    cipher: String,
    kdf: String,
    iterations: u32,
    salt: String,
    nonce: String,
    data: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SyncablePreferences {
    pub locale: String,
    pub theme: String,
    pub currency: String,
    pub storage_provider: String,
    #[serde(default)]
    pub storage_folder: String,
    #[serde(default)]
    pub encrypted_storage_token: Option<String>,
    #[serde(default)]
    pub avatar_data_url: Option<String>,
    pub username: String,
    pub email: String,
    pub registered_at: String,
}

fn validate_postgres_url(url: &str) -> Result<&str, String> {
    let trimmed = url.trim();
    if trimmed.starts_with("postgres://") || trimmed.starts_with("postgresql://") {
        Ok(trimmed)
    } else {
        Err("Invalid PostgreSQL URL scheme".to_string())
    }
}

fn sanitize_account_key(email: &str, username: &str) -> String {
    let candidate = if !email.trim().is_empty() {
        email.trim()
    } else if !username.trim().is_empty() {
        username.trim()
    } else {
        "local-default"
    };
    candidate.chars().take(120).collect()
}

fn sanitize_db_error(err: &tokio_postgres::Error) -> String {
    let msg = err.to_string();
    if msg.contains("postgres://") || msg.contains("postgresql://") {
        "Could not connect to PostgreSQL server (check host, port, or credentials)".to_string()
    } else {
        msg
    }
}

fn build_tls_connector() -> MakeRustlsConnect {
    let mut root_store = rustls::RootCertStore::empty();
    root_store.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
    // Keep ring provider to avoid CMake/NASM build dependencies across macOS/Windows/Linux/mobile.
    #[allow(deprecated)]
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let config = ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .expect("valid TLS protocol versions")
        .with_root_certificates(root_store)
        .with_no_client_auth();
    MakeRustlsConnect::new(config)
}

async fn connect_postgres(url: &str) -> Result<Client, String> {
    let lower = url.to_ascii_lowercase();
    let force_no_tls = lower.contains("sslmode=disable");

    if !force_no_tls {
        let tls = build_tls_connector();
        match tokio_postgres::connect(url, tls).await {
            Ok((client, connection)) => {
                tauri::async_runtime::spawn(async move {
                    let _ = connection.await;
                });
                return Ok(client);
            }
            Err(tls_err) => {
                // Only fall back to NoTls if sslmode wasn't explicitly required (e.g. local dev DB)
                let requires_tls = lower.contains("sslmode=require")
                    || lower.contains("sslmode=verify-ca")
                    || lower.contains("sslmode=verify-full");
                if requires_tls {
                    return Err(sanitize_db_error(&tls_err));
                }
            }
        }
    }

    let (client, connection) = tokio_postgres::connect(url, NoTls)
        .await
        .map_err(|e| sanitize_db_error(&e))?;

    tauri::async_runtime::spawn(async move {
        let _ = connection.await;
    });

    Ok(client)
}

fn validate_safe_vault_path(raw: &str) -> Result<PathBuf, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Empty path".to_string());
    }
    let path = Path::new(trimmed);
    if !path.is_absolute() {
        return Err("Storage path must be absolute".to_string());
    }
    if path.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err("Parent directory traversal (..) is not allowed".to_string());
    }
    Ok(path.to_path_buf())
}

/// Initialize the local storage vault (data, files, images subdirectories).
#[tauri::command]
fn init_local_storage_vault(
    app: tauri::AppHandle,
    custom_path: Option<String>,
) -> Result<String, String> {
    let base_dir = match custom_path.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(raw) => validate_safe_vault_path(raw)?,
        None => app
            .path()
            .app_data_dir()
            .map_err(|_| "Could not resolve app data directory".to_string())?
            .join("larico-vault"),
    };

    for sub in ["data", "files", "images"] {
        std::fs::create_dir_all(base_dir.join(sub))
            .map_err(|e| format!("Failed to create storage directory ({sub}): {e}"))?;
    }

    Ok(base_dir.to_string_lossy().to_string())
}

fn derive_aes256_key(passphrase: &str, salt: &[u8]) -> Result<[u8; 32], String> {
    if passphrase.chars().count() < 8 {
        return Err("Vault passphrase must be at least 8 characters".to_string());
    }
    let mut key = [0u8; 32];
    pbkdf2_hmac::<Sha256>(passphrase.as_bytes(), salt, VAULT_PBKDF2_ITERATIONS, &mut key);
    Ok(key)
}

fn encrypt_with_aes256(passphrase: &str, plaintext: &str) -> Result<String, String> {
    let mut salt = [0u8; 16];
    let mut nonce_bytes = [0u8; 12];
    rand::thread_rng().fill_bytes(&mut salt);
    rand::thread_rng().fill_bytes(&mut nonce_bytes);

    let key = derive_aes256_key(passphrase, &salt)?;
    let cipher = Aes256Gcm::new_from_slice(&key)
        .map_err(|_| "Failed to initialize AES-256-GCM cipher".to_string())?;
    let nonce = Nonce::from_slice(&nonce_bytes);
    let ciphertext = cipher
        .encrypt(nonce, plaintext.as_bytes())
        .map_err(|_| "Encryption failed".to_string())?;

    let envelope = EncryptedVaultEnvelope {
        version: 1,
        cipher: "AES-256-GCM".to_string(),
        kdf: "PBKDF2-HMAC-SHA256".to_string(),
        iterations: VAULT_PBKDF2_ITERATIONS,
        salt: BASE64.encode(salt),
        nonce: BASE64.encode(nonce_bytes),
        data: BASE64.encode(ciphertext),
    };

    serde_json::to_string(&envelope).map_err(|_| "Failed to serialize encrypted envelope".to_string())
}

fn decrypt_with_aes256(passphrase: &str, envelope_json: &str) -> Result<String, String> {
    let envelope: EncryptedVaultEnvelope = serde_json::from_str(envelope_json)
        .map_err(|_| "Invalid encrypted vault envelope".to_string())?;

    if envelope.iterations != VAULT_PBKDF2_ITERATIONS {
        return Err("Unsupported PBKDF2 iteration count".to_string());
    }

    let salt = BASE64
        .decode(&envelope.salt)
        .map_err(|_| "Invalid salt encoding".to_string())?;
    let nonce_bytes = BASE64
        .decode(&envelope.nonce)
        .map_err(|_| "Invalid nonce encoding".to_string())?;
    let ciphertext = BASE64
        .decode(&envelope.data)
        .map_err(|_| "Invalid ciphertext encoding".to_string())?;

    if nonce_bytes.len() != 12 {
        return Err("Invalid AES-GCM nonce length".to_string());
    }

    let key = derive_aes256_key(passphrase, &salt)?;
    let cipher = Aes256Gcm::new_from_slice(&key)
        .map_err(|_| "Failed to initialize AES-256-GCM cipher".to_string())?;
    let nonce = Nonce::from_slice(&nonce_bytes);
    let plaintext = cipher
        .decrypt(nonce, ciphertext.as_ref())
        .map_err(|_| "Decryption failed (wrong passphrase or corrupted data)".to_string())?;

    String::from_utf8(plaintext).map_err(|_| "Decrypted data is not valid UTF-8".to_string())
}

#[tauri::command]
fn encrypt_vault_data(passphrase: String, plaintext: String) -> Result<String, String> {
    encrypt_with_aes256(&passphrase, &plaintext)
}

#[tauri::command]
fn decrypt_vault_data(passphrase: String, envelope_json: String) -> Result<String, String> {
    decrypt_with_aes256(&passphrase, &envelope_json)
}

#[tauri::command]
fn save_encrypted_vault_file(
    vault_dir: String,
    category: String,
    filename: String,
    passphrase: String,
    plaintext: String,
) -> Result<String, String> {
    if !matches!(category.as_str(), "data" | "files" | "images") {
        return Err("Category must be data, files, or images".to_string());
    }
    let clean_name = filename.trim();
    if clean_name.is_empty()
        || clean_name.contains('/')
        || clean_name.contains('\\')
        || clean_name.contains("..")
    {
        return Err("Invalid filename".to_string());
    }

    let base_dir = validate_safe_vault_path(&vault_dir)?;
    let target_dir = base_dir.join(&category);
    std::fs::create_dir_all(&target_dir)
        .map_err(|e| format!("Failed to prepare vault directory: {e}"))?;

    let encrypted = encrypt_with_aes256(&passphrase, &plaintext)?;
    let target_file = target_dir.join(format!("{clean_name}.enc"));
    std::fs::write(&target_file, encrypted)
        .map_err(|e| format!("Failed to write encrypted vault file: {e}"))?;

    Ok(target_file.to_string_lossy().to_string())
}

fn validate_session_uuid(raw: &str) -> Result<String, String> {
    let clean = raw.trim();
    if clean.is_empty()
        || clean.len() > 64
        || !clean.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return Err("Invalid session identifier".to_string());
    }
    Ok(clean.to_string())
}

fn validate_session_url(raw: &str) -> Result<tauri::Url, String> {
    let trimmed = raw.trim();
    let candidate = if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        trimmed.to_string()
    } else {
        format!("https://{trimmed}")
    };
    let parsed = tauri::Url::parse(&candidate).map_err(|_| "Invalid session URL".to_string())?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err("Only http:// and https:// URLs are allowed".to_string());
    }
    Ok(parsed)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SessionBounds {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

const SESSION_NOTIFICATION_BRIDGE_JS: &str = r#"
(function () {
  if (window.__laricoNotifyPatched) return;
  window.__laricoNotifyPatched = true;
  var NativeNotification = window.Notification;
  function sendToHost(title, body) {
    try {
      var prev = document.title;
      var payload = JSON.stringify({
        title: String(title || '').slice(0, 120),
        body: String(body || '').slice(0, 240)
      });
      document.title = '__LARICO_NOTIFY__:' + payload;
      Promise.resolve().then(function () {
        if (document.title.indexOf('__LARICO_NOTIFY__:') === 0) {
          document.title = prev;
        }
      });
    } catch (_) {}
  }
  function LaricoNotification(title, options) {
    var body = options && typeof options.body === 'string' ? options.body : '';
    sendToHost(title, body);
    this.title = String(title || '');
    this.body = body;
    this.close = function () {};
  }
  LaricoNotification.permission = 'granted';
  LaricoNotification.requestPermission = function (cb) {
    if (typeof cb === 'function') { try { cb('granted'); } catch (_) {} }
    return Promise.resolve('granted');
  };
  try {
    window.Notification = LaricoNotification;
  } catch (_) {
    if (NativeNotification) {
      try {
        Object.defineProperty(window, 'Notification', { value: LaricoNotification, configurable: true });
      } catch (_) {}
    }
  }
})();
"#;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SessionNotificationEvent {
    uuid: String,
    title: String,
    body: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SessionTitleEvent {
    uuid: String,
    title: String,
    unread_count: Option<u32>,
}

fn extract_unread_count(title: &str) -> Option<u32> {
    let trimmed = title.trim();
    if trimmed.is_empty() || trimmed.starts_with("__LARICO_NOTIFY__:") {
        return None;
    }
    let bytes = trimmed.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'(' || bytes[i] == b'[' {
            let close = if bytes[i] == b'(' { b')' } else { b']' };
            let start = i + 1;
            let mut end = start;
            while end < bytes.len() && bytes[end].is_ascii_digit() {
                end += 1;
            }
            if end > start && end < bytes.len() && bytes[end] == close {
                if let Ok(n) = trimmed[start..end].parse::<u32>() {
                    if n > 0 {
                        return Some(n);
                    }
                }
            }
        }
        i += 1;
    }
    None
}

#[tauri::command]
fn focus_main_window(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
    Ok(())
}

static ACTIVE_SESSIONS: OnceLock<Mutex<Vec<String>>> = OnceLock::new();

fn session_label(uuid: &str) -> String {
    format!("ms-{uuid}")
}

#[tauri::command]
async fn open_isolated_session(
    app: tauri::AppHandle,
    uuid: String,
    url: String,
    bounds: SessionBounds,
) -> Result<(), String> {
    let clean_uuid = validate_session_uuid(&uuid)?;
    let parsed_url = validate_session_url(&url)?;
    let label = session_label(&clean_uuid);

    // Hide all other embedded session webviews first
    let active_labels: Vec<String> = ACTIVE_SESSIONS
        .get_or_init(|| Mutex::new(Vec::new()))
        .lock()
        .map(|g| g.clone())
        .unwrap_or_default();

    for other in active_labels {
        if other != label {
            if let Some(wv) = app.get_webview(&other) {
                let _ = wv.hide();
            }
        }
    }

    if let Some(existing) = app.get_webview(&label) {
        let _ = existing.set_position(LogicalPosition::new(bounds.x, bounds.y));
        let _ = existing.set_size(LogicalSize::new(bounds.width, bounds.height));
        let _ = existing.show();
        let _ = existing.set_focus();
        return Ok(());
    }

    let main_window = app
        .get_window("main")
        .ok_or_else(|| "Main window not found".to_string())?;

    let profile_dir = app
        .path()
        .app_data_dir()
        .map_err(|_| "Could not resolve app data directory".to_string())?
        .join("multi-session-profiles")
        .join(&clean_uuid);

    std::fs::create_dir_all(&profile_dir)
        .map_err(|e| format!("Failed to create isolated profile directory: {e}"))?;

    let uuid_for_title = clean_uuid.clone();
    let builder = WebviewBuilder::new(&label, WebviewUrl::External(parsed_url))
        .data_directory(profile_dir)
        .initialization_script(SESSION_NOTIFICATION_BRIDGE_JS)
        .on_document_title_changed(move |wv, title| {
            let app_handle = wv.app_handle();
            if let Some(raw_json) = title.strip_prefix("__LARICO_NOTIFY__:") {
                if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(raw_json) {
                    let n_title = parsed
                        .get("title")
                        .and_then(|v| v.as_str())
                        .unwrap_or("New notification")
                        .chars()
                        .take(120)
                        .collect::<String>();
                    let n_body = parsed
                        .get("body")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .chars()
                        .take(240)
                        .collect::<String>();
                    let _ = app_handle.emit_to(
                        "main",
                        "ms-session-notification",
                        SessionNotificationEvent {
                            uuid: uuid_for_title.clone(),
                            title: n_title,
                            body: n_body,
                        },
                    );
                }
                return;
            }

            let unread_count = extract_unread_count(&title);
            let _ = app_handle.emit_to(
                "main",
                "ms-session-title",
                SessionTitleEvent {
                    uuid: uuid_for_title.clone(),
                    title: title.chars().take(160).collect(),
                    unread_count,
                },
            );
        });

    main_window
        .add_child(
            builder,
            LogicalPosition::new(bounds.x, bounds.y),
            LogicalSize::new(bounds.width, bounds.height),
        )
        .map_err(|e| format!("Failed to create isolated webview: {e}"))?;

    if let Ok(mut guard) = ACTIVE_SESSIONS.get_or_init(|| Mutex::new(Vec::new())).lock() {
        if !guard.contains(&label) {
            guard.push(label);
        }
    }

    Ok(())
}

#[tauri::command]
fn set_session_bounds(
    app: tauri::AppHandle,
    uuid: String,
    bounds: SessionBounds,
) -> Result<(), String> {
    let clean_uuid = validate_session_uuid(&uuid)?;
    let label = session_label(&clean_uuid);
    if let Some(wv) = app.get_webview(&label) {
        let _ = wv.set_position(LogicalPosition::new(bounds.x, bounds.y));
        let _ = wv.set_size(LogicalSize::new(bounds.width, bounds.height));
    }
    Ok(())
}

#[tauri::command]
fn hide_all_sessions(app: tauri::AppHandle) -> Result<(), String> {
    let labels: Vec<String> = ACTIVE_SESSIONS
        .get_or_init(|| Mutex::new(Vec::new()))
        .lock()
        .map(|g| g.clone())
        .unwrap_or_default();

    for label in labels {
        if let Some(wv) = app.get_webview(&label) {
            let _ = wv.hide();
        }
    }
    Ok(())
}

#[tauri::command]
fn close_isolated_session(app: tauri::AppHandle, uuid: String) -> Result<(), String> {
    let clean_uuid = validate_session_uuid(&uuid)?;
    let label = session_label(&clean_uuid);
    if let Some(wv) = app.get_webview(&label) {
        let _ = wv.close();
    }
    if let Ok(mut guard) = ACTIVE_SESSIONS.get_or_init(|| Mutex::new(Vec::new())).lock() {
        guard.retain(|l| l != &label);
    }
    Ok(())
}

#[tauri::command]
fn navigate_isolated_session(
    app: tauri::AppHandle,
    uuid: String,
    action: String,
    url: Option<String>,
) -> Result<(), String> {
    let clean_uuid = validate_session_uuid(&uuid)?;
    let label = session_label(&clean_uuid);
    let Some(wv) = app.get_webview(&label) else {
        return Err("Session webview is not active".to_string());
    };

    match action.as_str() {
        "reload" => wv.reload().map_err(|e| e.to_string()),
        "back" => wv.eval("window.history.back()").map_err(|e| e.to_string()),
        "forward" => wv.eval("window.history.forward()").map_err(|e| e.to_string()),
        "home" => {
            if let Some(raw_url) = url {
                let parsed = validate_session_url(&raw_url)?;
                wv.navigate(parsed).map_err(|e| e.to_string())
            } else {
                Ok(())
            }
        }
        _ => Err("Unsupported navigation action".to_string()),
    }
}

#[tauri::command]
fn delete_session_profile(app: tauri::AppHandle, uuid: String) -> Result<(), String> {
    let clean_uuid = validate_session_uuid(&uuid)?;
    let _ = close_isolated_session(app.clone(), clean_uuid.clone());
    let profile_dir = app
        .path()
        .app_data_dir()
        .map_err(|_| "Could not resolve app data directory".to_string())?
        .join("multi-session-profiles")
        .join(&clean_uuid);
    if profile_dir.exists() {
        std::fs::remove_dir_all(&profile_dir)
            .map_err(|e| format!("Failed to remove session profile: {e}"))?;
    }
    Ok(())
}

#[tauri::command]
async fn upload_encrypted_dropbox_file(
    token: String,
    dropbox_path: String,
    passphrase: String,
    plaintext: String,
) -> Result<String, String> {
    let clean_token = token.trim();
    if clean_token.is_empty() {
        return Err("Dropbox access token is required".to_string());
    }
    let clean_path = dropbox_path.trim();
    if !clean_path.starts_with('/') || clean_path.contains("..") {
        return Err("Invalid Dropbox path".to_string());
    }

    let encrypted = encrypt_with_aes256(&passphrase, &plaintext)?;
    let api_arg = serde_json::json!({
        "path": clean_path,
        "mode": "overwrite",
        "autorename": false,
        "mute": true
    })
    .to_string();

    let client = reqwest::Client::new();
    let res = client
        .post("https://content.dropboxapi.com/2/files/upload")
        .bearer_auth(clean_token)
        .header("Dropbox-API-Arg", api_arg)
        .header("Content-Type", "application/octet-stream")
        .body(encrypted)
        .send()
        .await
        .map_err(|_| "Could not reach Dropbox upload API".to_string())?;

    if !res.status().is_success() {
        return Err(format!("Dropbox upload returned HTTP {}", res.status().as_u16()));
    }

    Ok(clean_path.to_string())
}

#[derive(Debug, Deserialize)]
struct OAuthTokenPayload {
    access_token: String,
    state: String,
}

fn generate_oauth_state() -> String {
    let mut bytes = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut bytes);
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

static OAUTH_TASK: OnceLock<Mutex<Option<tauri::async_runtime::JoinHandle<()>>>> = OnceLock::new();

#[tauri::command]
async fn start_oauth_loopback(app: tauri::AppHandle) -> Result<String, String> {
    // Abort any previous OAuth loopback listener so port 17420 is released immediately.
    if let Some(prev_handle) = OAUTH_TASK
        .get_or_init(|| Mutex::new(None))
        .lock()
        .ok()
        .and_then(|mut guard| guard.take())
    {
        prev_handle.abort();
        tokio::time::sleep(std::time::Duration::from_millis(60)).await;
    }

    let expected_state = generate_oauth_state();
    let mut listener = None;
    for _ in 0..5 {
        match TcpListener::bind("127.0.0.1:17420").await {
            Ok(l) => {
                listener = Some(l);
                break;
            }
            Err(_) => {
                tokio::time::sleep(std::time::Duration::from_millis(60)).await;
            }
        }
    }
    let listener = listener.ok_or_else(|| {
        "Could not start OAuth callback listener on 127.0.0.1:17420 (port busy)".to_string()
    })?;

    let state_clone = expected_state.clone();
    let handle = tauri::async_runtime::spawn(async move {
        let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(180);
        loop {
            let accept_res = tokio::time::timeout_at(deadline, listener.accept()).await;
            let Ok(Ok((mut socket, _))) = accept_res else {
                break;
            };

            let mut buf = vec![0u8; 8192];
            let Ok(n) = socket.read(&mut buf).await else {
                continue;
            };
            if n == 0 {
                continue;
            }
            let req = String::from_utf8_lossy(&buf[..n]);

            if req.starts_with("GET /oauth/callback")
                || req.starts_with("GET / ")
                || req.starts_with("GET /?")
            {
                let html = r#"<!doctype html>
<html>
<head><meta charset="utf-8"><title>Larico App OAuth</title></head>
<body style="font-family:-apple-system,sans-serif;background:#070B12;color:#F1F2FA;display:grid;place-items:center;min-height:100dvh;margin:0;">
  <div style="text-align:center;max-width:420px;padding:24px;border-radius:16px;background:#20283A;border:1px solid #38445A;">
    <h2 id="title" style="margin:0 0 8px;">Connecting to Larico App...</h2>
    <p id="desc" style="margin:0;color:#ADB7CA;font-size:14px;">Completing authorization.</p>
  </div>
  <script>
    (async () => {
      const hash = new URLSearchParams(window.location.hash.slice(1));
      const token = hash.get('access_token');
      const state = hash.get('state') || '';
      if (!token) {
        document.getElementById('title').textContent = 'Authorization failed';
        document.getElementById('desc').textContent = 'No access_token returned.';
        return;
      }
      history.replaceState(null, '', '/oauth/callback');
      const res = await fetch('/oauth/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ access_token: token, state })
      });
      if (res.ok) {
        document.getElementById('title').textContent = 'Connected to Larico App!';
        document.getElementById('desc').textContent = 'You can close this tab and return to Larico App.';
      } else {
        document.getElementById('title').textContent = 'State verification failed';
        document.getElementById('desc').textContent = 'Please retry from Larico App.';
      }
    })();
  </script>
</body>
</html>"#;
                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    html.len(),
                    html
                );
                let _ = socket.write_all(resp.as_bytes()).await;
            } else if req.starts_with("POST /oauth/token") {
                let body = req.split("\r\n\r\n").nth(1).unwrap_or("");
                let parsed: Result<OAuthTokenPayload, _> = serde_json::from_str(body.trim());
                if let Ok(payload) = parsed {
                    if payload.state == state_clone && !payload.access_token.is_empty() {
                        let _ = app.emit("oauth-token-received", payload.access_token);
                        if let Some(win) = app.get_webview_window("main") {
                            let _ = win.unminimize();
                            let _ = win.set_focus();
                        }
                        let resp = "HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok";
                        let _ = socket.write_all(resp.as_bytes()).await;
                        break;
                    }
                }
                let resp = "HTTP/1.1 400 Bad Request\r\nContent-Length: 3\r\nConnection: close\r\n\r\nerr";
                let _ = socket.write_all(resp.as_bytes()).await;
            } else {
                let resp = "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                let _ = socket.write_all(resp.as_bytes()).await;
            }
        }
    });

    if let Ok(mut guard) = OAUTH_TASK.get_or_init(|| Mutex::new(None)).lock() {
        *guard = Some(handle);
    }

    Ok(expected_state)
}

#[tauri::command]
async fn get_storage_status(
    app: tauri::AppHandle,
    provider: String,
    folder: String,
    token: String,
) -> Result<StorageStatusInfo, String> {
    let clean_provider = provider.trim().to_string();
    let clean_folder = folder.trim().to_string();
    let clean_token = token.trim().to_string();

    if clean_provider == "local" {
        let base_dir = if clean_folder.is_empty() {
            app.path()
                .app_data_dir()
                .map_err(|_| "Could not resolve app data directory".to_string())?
                .join("larico-vault")
        } else {
            validate_safe_vault_path(&clean_folder)?
        };

        for sub in ["data", "files", "images"] {
            std::fs::create_dir_all(base_dir.join(sub))
                .map_err(|e| format!("Failed to access local vault ({sub}): {e}"))?;
        }

        let total = fs4::total_space(&base_dir).ok();
        let avail = fs4::available_space(&base_dir).ok();
        let used = match (total, avail) {
            (Some(t), Some(a)) if t >= a => Some(t - a),
            _ => None,
        };

        return Ok(StorageStatusInfo {
            connected: true,
            provider: clean_provider,
            location: base_dir.to_string_lossy().to_string(),
            used_bytes: used,
            total_bytes: total,
            available_bytes: avail,
            detail: "Local AES-256 vault ready".to_string(),
        });
    }

    if clean_token.is_empty() {
        return Ok(StorageStatusInfo {
            connected: false,
            provider: clean_provider,
            location: if clean_folder.is_empty() {
                "/Apps/LaricoApp".to_string()
            } else {
                clean_folder
            },
            used_bytes: None,
            total_bytes: None,
            available_bytes: None,
            detail: "Access token required to verify cloud quota".to_string(),
        });
    }

    let client = reqwest::Client::new();
    let location = if clean_folder.is_empty() {
        "/Apps/LaricoApp".to_string()
    } else {
        clean_folder
    };

    match clean_provider.as_str() {
        "dropbox" => {
            let res = client
                .post("https://api.dropboxapi.com/2/users/get_space_usage")
                .bearer_auth(&clean_token)
                .send()
                .await
                .map_err(|_| "Could not reach Dropbox API".to_string())?;

            if !res.status().is_success() {
                return Err(format!("Dropbox returned HTTP {}", res.status().as_u16()));
            }
            let json: serde_json::Value = res
                .json()
                .await
                .map_err(|_| "Invalid Dropbox response".to_string())?;
            let used = json.get("used").and_then(|v| v.as_u64());
            let total = json
                .get("allocation")
                .and_then(|a| a.get("allocated"))
                .and_then(|v| v.as_u64());
            let avail = match (total, used) {
                (Some(t), Some(u)) if t >= u => Some(t - u),
                _ => None,
            };
            Ok(StorageStatusInfo {
                connected: true,
                provider: clean_provider,
                location,
                used_bytes: used,
                total_bytes: total,
                available_bytes: avail,
                detail: "Dropbox connected".to_string(),
            })
        }
        "google-drive" => {
            let res = client
                .get("https://www.googleapis.com/drive/v3/about?fields=storageQuota")
                .bearer_auth(&clean_token)
                .send()
                .await
                .map_err(|_| "Could not reach Google Drive API".to_string())?;

            if !res.status().is_success() {
                return Err(format!("Google Drive returned HTTP {}", res.status().as_u16()));
            }
            let json: serde_json::Value = res
                .json()
                .await
                .map_err(|_| "Invalid Google Drive response".to_string())?;
            let quota = json.get("storageQuota");
            let used = quota
                .and_then(|q| q.get("usage"))
                .and_then(|v| v.as_str())
                .and_then(|s| s.parse::<u64>().ok());
            let total = quota
                .and_then(|q| q.get("limit"))
                .and_then(|v| v.as_str())
                .and_then(|s| s.parse::<u64>().ok());
            let avail = match (total, used) {
                (Some(t), Some(u)) if t >= u => Some(t - u),
                _ => None,
            };
            Ok(StorageStatusInfo {
                connected: true,
                provider: clean_provider,
                location,
                used_bytes: used,
                total_bytes: total,
                available_bytes: avail,
                detail: "Google Drive connected".to_string(),
            })
        }
        "onedrive" => {
            let res = client
                .get("https://graph.microsoft.com/v1.0/me/drive")
                .bearer_auth(&clean_token)
                .send()
                .await
                .map_err(|_| "Could not reach OneDrive API".to_string())?;

            if !res.status().is_success() {
                return Err(format!("OneDrive returned HTTP {}", res.status().as_u16()));
            }
            let json: serde_json::Value = res
                .json()
                .await
                .map_err(|_| "Invalid OneDrive response".to_string())?;
            let quota = json.get("quota");
            let used = quota.and_then(|q| q.get("used")).and_then(|v| v.as_u64());
            let total = quota.and_then(|q| q.get("total")).and_then(|v| v.as_u64());
            let avail = quota
                .and_then(|q| q.get("remaining"))
                .and_then(|v| v.as_u64())
                .or_else(|| match (total, used) {
                    (Some(t), Some(u)) if t >= u => Some(t - u),
                    _ => None,
                });
            Ok(StorageStatusInfo {
                connected: true,
                provider: clean_provider,
                location,
                used_bytes: used,
                total_bytes: total,
                available_bytes: avail,
                detail: "OneDrive connected".to_string(),
            })
        }
        _ => Err("Unsupported storage provider".to_string()),
    }
}

/// Sanitize user input and return a Rust Hello World greeting for Larico App.
#[tauri::command]
fn hello_world(name: &str) -> String {
    let trimmed = name.trim();
    let safe_name: String = if trimmed.is_empty() {
        "Larico App".to_string()
    } else {
        trimmed.chars().take(64).collect()
    };

    format!("Hello, {safe_name}! Desde Rust + Tauri 2 (larico.app)")
}

/// Persist user preferences (currency, locale, theme, storage) to PostgreSQL.
#[tauri::command]
async fn sync_preferences_to_postgres(
    database_url: String,
    preferences: SyncablePreferences,
) -> Result<String, String> {
    let url = validate_postgres_url(&database_url)?;
    let account_key = sanitize_account_key(&preferences.email, &preferences.username);
    let payload = serde_json::to_value(&preferences)
        .map_err(|_| "Failed to serialize preferences".to_string())?;

    let client = connect_postgres(url).await?;

    client
        .batch_execute(
            "CREATE TABLE IF NOT EXISTS larico_user_preferences (
                account_key TEXT PRIMARY KEY,
                preferences JSONB NOT NULL,
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );",
        )
        .await
        .map_err(|e| format!("Failed to initialize preferences table: {}", sanitize_db_error(&e)))?;

    client
        .execute(
            "INSERT INTO larico_user_preferences (account_key, preferences, updated_at)
             VALUES ($1, $2, NOW())
             ON CONFLICT (account_key)
             DO UPDATE SET preferences = EXCLUDED.preferences, updated_at = NOW();",
            &[&account_key, &payload],
        )
        .await
        .map_err(|e| format!("Failed to save preferences: {}", sanitize_db_error(&e)))?;

    Ok(account_key)
}

/// Load user preferences from PostgreSQL by account key (email or username).
#[tauri::command]
async fn load_preferences_from_postgres(
    database_url: String,
    account_key: String,
) -> Result<Option<SyncablePreferences>, String> {
    let url = validate_postgres_url(&database_url)?;
    let key: String = account_key.trim().chars().take(120).collect();
    if key.is_empty() {
        return Err("Account key is required".to_string());
    }

    let client = connect_postgres(url).await?;

    let row = client
        .query_opt(
            "SELECT preferences FROM larico_user_preferences WHERE account_key = $1;",
            &[&key],
        )
        .await
        .map_err(|e| format!("Failed to query preferences: {}", sanitize_db_error(&e)))?;

    match row {
        Some(r) => {
            let val: serde_json::Value = r.get(0);
            let prefs: SyncablePreferences = serde_json::from_value(val)
                .map_err(|_| "Invalid preferences payload in database".to_string())?;
            Ok(Some(prefs))
        }
        None => Ok(None),
    }
}

/// Persist Multi-Session groups and sessions (encrypted when passphrase is set) to PostgreSQL.
#[tauri::command]
async fn sync_multi_sessions_to_postgres(
    database_url: String,
    account_key: String,
    data: serde_json::Value,
) -> Result<(), String> {
    let url = validate_postgres_url(&database_url)?;
    let key: String = account_key.trim().chars().take(120).collect();
    if key.is_empty() {
        return Err("Account key is required".to_string());
    }

    let client = connect_postgres(url).await?;

    client
        .batch_execute(
            "CREATE TABLE IF NOT EXISTS larico_multi_sessions (
                account_key TEXT PRIMARY KEY,
                data JSONB NOT NULL,
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );",
        )
        .await
        .map_err(|e| format!("Failed to initialize multi-sessions table: {}", sanitize_db_error(&e)))?;

    client
        .execute(
            "INSERT INTO larico_multi_sessions (account_key, data, updated_at)
             VALUES ($1, $2, NOW())
             ON CONFLICT (account_key)
             DO UPDATE SET data = EXCLUDED.data, updated_at = NOW();",
            &[&key, &data],
        )
        .await
        .map_err(|e| format!("Failed to save multi-sessions: {}", sanitize_db_error(&e)))?;

    Ok(())
}

/// Load Multi-Session groups and sessions from PostgreSQL by account key.
#[tauri::command]
async fn load_multi_sessions_from_postgres(
    database_url: String,
    account_key: String,
) -> Result<Option<serde_json::Value>, String> {
    let url = validate_postgres_url(&database_url)?;
    let key: String = account_key.trim().chars().take(120).collect();
    if key.is_empty() {
        return Err("Account key is required".to_string());
    }

    let client = connect_postgres(url).await?;

    client
        .batch_execute(
            "CREATE TABLE IF NOT EXISTS larico_multi_sessions (
                account_key TEXT PRIMARY KEY,
                data JSONB NOT NULL,
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );",
        )
        .await
        .map_err(|e| format!("Failed to initialize multi-sessions table: {}", sanitize_db_error(&e)))?;

    let row = client
        .query_opt(
            "SELECT data FROM larico_multi_sessions WHERE account_key = $1;",
            &[&key],
        )
        .await
        .map_err(|e| format!("Failed to query multi-sessions: {}", sanitize_db_error(&e)))?;

    Ok(row.map(|r| r.get(0)))
}

static MEDIA_PROXY_PORT: OnceLock<u16> = OnceLock::new();

fn validate_media_http_url(url: &str) -> Result<String, String> {
    let trimmed = url.trim();
    if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        Ok(trimmed.to_string())
    } else {
        Err("Only http:// and https:// URLs are supported".to_string())
    }
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex, 16) {
                    out.push(val);
                    i += 3;
                    continue;
                }
            }
        } else if bytes[i] == b'+' {
            out.push(b' ');
            i += 1;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

async fn handle_proxy_connection(mut stream: tokio::net::TcpStream, client: reqwest::Client) {
    let mut buf = vec![0u8; 8192];
    let n = match stream.read(&mut buf).await {
        Ok(n) if n > 0 => n,
        _ => return,
    };

    let req_text = String::from_utf8_lossy(&buf[..n]);
    let first_line = req_text.lines().next().unwrap_or("");
    let mut parts = first_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let path_and_query = parts.next().unwrap_or("");

    if method.eq_ignore_ascii_case("OPTIONS") {
        let resp = concat!(
            "HTTP/1.1 204 No Content\r\n",
            "Access-Control-Allow-Origin: *\r\n",
            "Access-Control-Allow-Methods: GET, HEAD, OPTIONS\r\n",
            "Access-Control-Allow-Headers: Range, Content-Type\r\n",
            "Connection: close\r\n\r\n"
        );
        let _ = stream.write_all(resp.as_bytes()).await;
        return;
    }

    if !method.eq_ignore_ascii_case("GET") && !method.eq_ignore_ascii_case("HEAD") {
        let _ = stream
            .write_all(b"HTTP/1.1 405 Method Not Allowed\r\nConnection: close\r\n\r\n")
            .await;
        return;
    }

    let query = path_and_query.split_once('?').map(|(_, q)| q).unwrap_or("");
    let target_url = query
        .split('&')
        .filter_map(|kv| kv.split_once('='))
        .find(|(k, _)| *k == "url")
        .map(|(_, v)| percent_decode(v))
        .unwrap_or_default();

    let Ok(valid_url) = validate_media_http_url(&target_url) else {
        let _ = stream
            .write_all(b"HTTP/1.1 400 Bad Request\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n")
            .await;
        return;
    };

    let mut req_builder = client
        .get(&valid_url)
        .header("User-Agent", "LaricoMediaPlayer/1.0")
        .header("Icy-MetaData", "0");

    for line in req_text.lines().skip(1) {
        if let Some((name, value)) = line.split_once(':') {
            if name.trim().eq_ignore_ascii_case("Range") {
                req_builder = req_builder.header("Range", value.trim());
            }
        }
    }

    let mut upstream = match req_builder.send().await {
        Ok(resp) => resp,
        Err(_) => {
            let _ = stream
                .write_all(b"HTTP/1.1 502 Bad Gateway\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n")
                .await;
            return;
        }
    };

    let status = upstream.status();
    let status_line = format!(
        "HTTP/1.1 {} {}\r\n",
        status.as_u16(),
        status.canonical_reason().unwrap_or("OK")
    );

    let mut headers = String::from(&status_line);
    headers.push_str("Access-Control-Allow-Origin: *\r\n");
    headers.push_str("Access-Control-Allow-Headers: Range, Content-Type\r\n");
    headers.push_str("Access-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges, Content-Type\r\n");
    headers.push_str("Connection: close\r\n");

    let content_type = upstream
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("application/octet-stream");
    headers.push_str(&format!("Content-Type: {}\r\n", content_type));

    if let Some(len) = upstream.headers().get(reqwest::header::CONTENT_LENGTH).and_then(|v| v.to_str().ok()) {
        headers.push_str(&format!("Content-Length: {}\r\n", len));
    }
    if let Some(range) = upstream.headers().get(reqwest::header::CONTENT_RANGE).and_then(|v| v.to_str().ok()) {
        headers.push_str(&format!("Content-Range: {}\r\n", range));
    }
    if let Some(accept) = upstream.headers().get(reqwest::header::ACCEPT_RANGES).and_then(|v| v.to_str().ok()) {
        headers.push_str(&format!("Accept-Ranges: {}\r\n", accept));
    }
    headers.push_str("\r\n");

    if stream.write_all(headers.as_bytes()).await.is_err() {
        return;
    }

    if method.eq_ignore_ascii_case("HEAD") {
        return;
    }

    while let Ok(Some(chunk)) = upstream.chunk().await {
        if stream.write_all(&chunk).await.is_err() {
            break;
        }
    }
}

#[tauri::command]
async fn fetch_media_text(url: String) -> Result<String, String> {
    let valid_url = validate_media_http_url(&url)?;
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .build()
        .map_err(|e| format!("Failed to build HTTP client: {}", e))?;

    let mut resp = client
        .get(&valid_url)
        .header("User-Agent", "LaricoMediaPlayer/1.0")
        .send()
        .await
        .map_err(|e| format!("Network request failed: {}", e))?;

    if !resp.status().is_success() {
        return Err(format!("HTTP {}", resp.status().as_u16()));
    }

    let ct = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_lowercase();

    let is_mpegurl = ct.contains("mpegurl");
    if !is_mpegurl && (ct.starts_with("audio/") || ct.starts_with("video/")) {
        return Err("BINARY_MEDIA_STREAM".to_string());
    }

    // Cap text playlist reads at 8 MB so an unlabelled infinite stream never hangs
    const MAX_BYTES: usize = 8 * 1024 * 1024;
    let mut buf = Vec::new();
    while let Ok(Some(chunk)) = resp.chunk().await {
        if buf.len() + chunk.len() > MAX_BYTES {
            let remaining = MAX_BYTES.saturating_sub(buf.len());
            buf.extend_from_slice(&chunk[..remaining]);
            break;
        }
        buf.extend_from_slice(&chunk);
    }

    Ok(String::from_utf8_lossy(&buf).to_string())
}

#[tauri::command]
async fn get_media_proxy_port() -> Result<u16, String> {
    if let Some(&port) = MEDIA_PROXY_PORT.get() {
        return Ok(port);
    }

    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|e| format!("Failed to bind local media proxy: {}", e))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("Failed to read proxy address: {}", e))?
        .port();

    let client = reqwest::Client::builder()
        .build()
        .map_err(|e| format!("Failed to build proxy HTTP client: {}", e))?;

    tauri::async_runtime::spawn(async move {
        loop {
            let Ok((stream, _)) = listener.accept().await else {
                continue;
            };
            let client_clone = client.clone();
            tauri::async_runtime::spawn(async move {
                handle_proxy_connection(stream, client_clone).await;
            });
        }
    });

    let _ = MEDIA_PROXY_PORT.set(port);
    Ok(port)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .invoke_handler(tauri::generate_handler![
            hello_world,
            init_local_storage_vault,
            get_storage_status,
            start_oauth_loopback,
            encrypt_vault_data,
            decrypt_vault_data,
            save_encrypted_vault_file,
            upload_encrypted_dropbox_file,
            open_isolated_session,
            set_session_bounds,
            hide_all_sessions,
            close_isolated_session,
            navigate_isolated_session,
            delete_session_profile,
            focus_main_window,
            sync_preferences_to_postgres,
            load_preferences_from_postgres,
            sync_multi_sessions_to_postgres,
            load_multi_sessions_from_postgres,
            fetch_media_text,
            get_media_proxy_port
        ])
        .run(tauri::generate_context!())
        .expect("error while running Larico App");
}

#[cfg(test)]
mod tests {
    use super::{
        decrypt_with_aes256, encrypt_with_aes256, hello_world, sanitize_account_key,
        validate_postgres_url, validate_safe_vault_path, validate_session_url,
        validate_session_uuid,
    };

    #[test]
    fn hello_world_defaults_when_empty() {
        assert_eq!(
            hello_world("   "),
            "Hello, Larico App! Desde Rust + Tauri 2 (larico.app)"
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

    #[test]
    fn validates_postgres_url_scheme() {
        assert!(validate_postgres_url("postgres://user:pass@localhost:5432/larico").is_ok());
        assert!(validate_postgres_url("postgresql://localhost/larico").is_ok());
        assert!(validate_postgres_url("mysql://localhost/larico").is_err());
    }

    #[test]
    fn sanitizes_account_key_prefers_email() {
        assert_eq!(sanitize_account_key("  ana@larico.app ", "Ana"), "ana@larico.app");
        assert_eq!(sanitize_account_key("", "  Ana "), "Ana");
        assert_eq!(sanitize_account_key("", ""), "local-default");
    }

    #[test]
    fn validates_vault_path_rejects_traversal_and_relative() {
        assert!(validate_safe_vault_path("/Users/larico/Documents/LaricoVault").is_ok());
        assert!(validate_safe_vault_path("relative/path").is_err());
        assert!(validate_safe_vault_path("/Users/larico/../etc").is_err());
    }

    #[test]
    fn encrypts_and_decrypts_with_aes256_pbkdf2_320k() {
        let secret = "larico-master-pass-2026";
        let payload = r#"{"notes":"hola","currency":"USD"}"#;
        let encrypted = encrypt_with_aes256(secret, payload).expect("encryption should succeed");
        assert!(encrypted.contains("AES-256-GCM"));
        assert!(encrypted.contains("320000"));
        assert!(!encrypted.contains("hola"));

        let decrypted = decrypt_with_aes256(secret, &encrypted).expect("decryption should succeed");
        assert_eq!(decrypted, payload);

        assert!(decrypt_with_aes256("wrong-passphrase", &encrypted).is_err());
    }

    #[test]
    fn validates_session_uuid_and_url() {
        assert!(validate_session_uuid("wa-work-01").is_ok());
        assert!(validate_session_uuid("../etc").is_err());
        assert!(validate_session_url("https://web.whatsapp.com").is_ok());
        assert!(validate_session_url("javascript:alert(1)").is_err());
    }
}

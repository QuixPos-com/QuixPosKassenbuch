mod db;
mod s3;

use db::{DbExecuteResult, DbInfo, DbState, DbStatement};
use s3::{S3Credentials, S3ListResponse, S3ObjectContent};
use serde_json::{Map, Value as JsonValue};
use tauri::Manager;

#[tauri::command]
async fn s3_list_objects(credentials: S3Credentials) -> Result<S3ListResponse, String> {
    s3::list_objects(&credentials).await.map_err(|err| {
        eprintln!("[QuixPosKassenbuch] s3_list_objects failed: {err}");
        err
    })
}

#[tauri::command]
async fn s3_get_object(
    credentials: S3Credentials,
    key: String,
) -> Result<S3ObjectContent, String> {
    s3::get_object(&credentials, &key).await.map_err(|err| {
        eprintln!("[QuixPosKassenbuch] s3_get_object({key}) failed: {err}");
        err
    })
}

#[tauri::command]
async fn db_init(state: tauri::State<'_, DbState>) -> Result<DbInfo, String> {
    let db = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || db::get_db_info(&db))
        .await
        .map_err(|e| format!("db_init task join error: {e}"))?
}

#[tauri::command]
async fn db_select(
    state: tauri::State<'_, DbState>,
    sql: String,
    params: Vec<JsonValue>,
) -> Result<Vec<Map<String, JsonValue>>, String> {
    let db = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || db::select_rows(&db, &sql, &params))
        .await
        .map_err(|e| format!("db_select task join error: {e}"))?
}

#[tauri::command]
async fn db_execute(
    state: tauri::State<'_, DbState>,
    sql: String,
    params: Vec<JsonValue>,
) -> Result<DbExecuteResult, String> {
    let db = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || db::execute_one(&db, &sql, &params))
        .await
        .map_err(|e| format!("db_execute task join error: {e}"))?
}

#[tauri::command]
async fn db_batch(
    state: tauri::State<'_, DbState>,
    statements: Vec<DbStatement>,
) -> Result<(), String> {
    let db = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || db::execute_batch_tx(&db, &statements))
        .await
        .map_err(|e| format!("db_batch task join error: {e}"))?
}

#[tauri::command]
async fn db_exec_script(
    state: tauri::State<'_, DbState>,
    sql: String,
) -> Result<(), String> {
    let db = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || db::exec_script(&db, &sql))
        .await
        .map_err(|e| format!("db_exec_script task join error: {e}"))?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let db_state = db::init_db_state(app.handle())
                .map_err(|err| std::io::Error::other(err))?;
            app.manage(db_state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            s3_list_objects,
            s3_get_object,
            db_init,
            db_select,
            db_execute,
            db_batch,
            db_exec_script
        ])
        .run(tauri::generate_context!())
        .expect("error while running QuixPosKassenbuch");
}

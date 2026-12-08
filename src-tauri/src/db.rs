use rusqlite::{params_from_iter, types::Value as SqlValue, types::ValueRef, Connection};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value as JsonValue};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Manager};

#[derive(Clone)]
pub struct DbState {
    pub path: PathBuf,
    pub conn: Arc<Mutex<Connection>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DbInfo {
    pub engine: String,
    pub persistence: String,
    pub location: String,
    pub sqlite_version: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DbExecuteResult {
    pub rows_affected: usize,
    pub last_insert_rowid: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DbStatement {
    pub sql: String,
    #[serde(default)]
    pub params: Vec<JsonValue>,
}

fn json_to_sql_value(value: &JsonValue) -> SqlValue {
    match value {
        JsonValue::Null => SqlValue::Null,
        JsonValue::Bool(b) => SqlValue::Integer(if *b { 1 } else { 0 }),
        JsonValue::Number(n) => {
            if let Some(i) = n.as_i64() {
                SqlValue::Integer(i)
            } else if let Some(u) = n.as_u64() {
                if u <= i64::MAX as u64 {
                    SqlValue::Integer(u as i64)
                } else {
                    SqlValue::Real(u as f64)
                }
            } else if let Some(f) = n.as_f64() {
                SqlValue::Real(f)
            } else {
                SqlValue::Null
            }
        }
        JsonValue::String(s) => SqlValue::Text(s.clone()),
        JsonValue::Array(_) | JsonValue::Object(_) => SqlValue::Text(value.to_string()),
    }
}

fn sql_ref_to_json(value: ValueRef<'_>) -> JsonValue {
    match value {
        ValueRef::Null => JsonValue::Null,
        ValueRef::Integer(i) => JsonValue::from(i),
        ValueRef::Real(f) => serde_json::Number::from_f64(f)
            .map(JsonValue::Number)
            .unwrap_or(JsonValue::Null),
        ValueRef::Text(bytes) => JsonValue::String(String::from_utf8_lossy(bytes).into_owned()),
        ValueRef::Blob(bytes) => JsonValue::Array(bytes.iter().map(|b| JsonValue::from(*b)).collect()),
    }
}

pub fn init_db_state(app: &AppHandle) -> Result<DbState, String> {
    let data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app_data_dir: {e}"))?;
    std::fs::create_dir_all(&data_dir)
        .map_err(|e| format!("Failed to create app data directory {}: {e}", data_dir.display()))?;

    let db_path = data_dir.join("kassenbuch.sqlite3");
    let conn = open_configured_connection(&db_path)?;

    Ok(DbState {
        path: db_path,
        conn: Arc::new(Mutex::new(conn)),
    })
}

pub fn open_configured_connection(path: &PathBuf) -> Result<Connection, String> {
    let conn = Connection::open(path)
        .map_err(|e| format!("Failed to open SQLite database {}: {e}", path.display()))?;

    conn.execute_batch(
        "PRAGMA journal_mode = WAL;
         PRAGMA synchronous = NORMAL;
         PRAGMA foreign_keys = ON;
         PRAGMA busy_timeout = 5000;
         PRAGMA temp_store = MEMORY;",
    )
    .map_err(|e| format!("Failed to configure SQLite PRAGMAs: {e}"))?;

    Ok(conn)
}

pub fn get_db_info(state: &DbState) -> Result<DbInfo, String> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| "Database mutex poisoned".to_string())?;
    let sqlite_version: String = conn
        .query_row("SELECT sqlite_version()", [], |row| row.get(0))
        .map_err(|e| format!("Failed to query sqlite_version(): {e}"))?;

    Ok(DbInfo {
        engine: "rusqlite-bundled".to_string(),
        persistence: "file".to_string(),
        location: state.path.display().to_string(),
        sqlite_version,
    })
}

pub fn select_rows(
    state: &DbState,
    sql: &str,
    params: &[JsonValue],
) -> Result<Vec<Map<String, JsonValue>>, String> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| "Database mutex poisoned".to_string())?;

    let mut stmt = conn
        .prepare_cached(sql)
        .map_err(|e| format!("SQL prepare failed: {e}"))?;

    let col_names: Vec<String> = stmt
        .column_names()
        .into_iter()
        .map(|s| s.to_string())
        .collect();

    let sql_params: Vec<SqlValue> = params.iter().map(json_to_sql_value).collect();
    let mut rows = stmt
        .query(params_from_iter(sql_params.iter()))
        .map_err(|e| format!("SQL query failed: {e}"))?;

    let mut out = Vec::new();
    while let Some(row) = rows.next().map_err(|e| format!("SQL row read failed: {e}"))? {
        let mut obj = Map::with_capacity(col_names.len());
        for (idx, name) in col_names.iter().enumerate() {
            let val = row
                .get_ref(idx)
                .map_err(|e| format!("SQL column {name} read failed: {e}"))?;
            obj.insert(name.clone(), sql_ref_to_json(val));
        }
        out.push(obj);
    }

    Ok(out)
}

pub fn execute_one(
    state: &DbState,
    sql: &str,
    params: &[JsonValue],
) -> Result<DbExecuteResult, String> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| "Database mutex poisoned".to_string())?;

    let mut stmt = conn
        .prepare_cached(sql)
        .map_err(|e| format!("SQL prepare failed: {e}"))?;
    let sql_params: Vec<SqlValue> = params.iter().map(json_to_sql_value).collect();
    let rows_affected = stmt
        .execute(params_from_iter(sql_params.iter()))
        .map_err(|e| format!("SQL execute failed: {e}"))?;
    let last_insert_rowid = conn.last_insert_rowid();

    Ok(DbExecuteResult {
        rows_affected,
        last_insert_rowid,
    })
}

pub fn execute_batch_tx(state: &DbState, statements: &[DbStatement]) -> Result<(), String> {
    let mut conn = state
        .conn
        .lock()
        .map_err(|_| "Database mutex poisoned".to_string())?;

    let tx = conn
        .transaction()
        .map_err(|e| format!("Failed to begin SQLite transaction: {e}"))?;

    for (idx, item) in statements.iter().enumerate() {
        let mut stmt = tx
            .prepare_cached(&item.sql)
            .map_err(|e| format!("Batch statement #{idx} prepare failed: {e}"))?;
        let sql_params: Vec<SqlValue> = item.params.iter().map(json_to_sql_value).collect();
        stmt.execute(params_from_iter(sql_params.iter()))
            .map_err(|e| format!("Batch statement #{idx} execute failed: {e}"))?;
    }

    tx.commit()
        .map_err(|e| format!("Failed to commit SQLite transaction: {e}"))?;

    Ok(())
}

pub fn exec_script(state: &DbState, sql: &str) -> Result<(), String> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| "Database mutex poisoned".to_string())?;

    conn.execute_batch(sql)
        .map_err(|e| format!("SQL batch script failed: {e}"))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn bundled_sqlite_smoke_test() {
        let mut path = std::env::temp_dir();
        path.push(format!(
            "quixpos_kassenbuch_test_{}.sqlite3",
            std::process::id()
        ));
        let _ = std::fs::remove_file(&path);

        let conn = open_configured_connection(&path).expect("open bundled sqlite");
        let state = DbState {
            path: path.clone(),
            conn: Arc::new(Mutex::new(conn)),
        };

        let info = get_db_info(&state).expect("get_db_info");
        assert_eq!(info.engine, "rusqlite-bundled");
        assert!(info.sqlite_version.starts_with("3."));

        exec_script(
            &state,
            "CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT, amount REAL);",
        )
        .expect("create table");

        execute_batch_tx(
            &state,
            &[
                DbStatement {
                    sql: "INSERT INTO t (id, name, amount) VALUES (?, ?, ?)".into(),
                    params: vec![json!(1), json!("R00001"), json!(12.5)],
                },
                DbStatement {
                    sql: "INSERT INTO t (id, name, amount) VALUES (?, ?, ?)".into(),
                    params: vec![json!(2), json!("R00002"), json!(7.5)],
                },
            ],
        )
        .expect("batch tx");

        let rows = select_rows(&state, "SELECT COUNT(*) AS cnt, SUM(amount) AS total FROM t", &[])
            .expect("select");
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].get("cnt").and_then(|v| v.as_i64()), Some(2));
        assert_eq!(rows[0].get("total").and_then(|v| v.as_f64()), Some(20.0));

        drop(state);
        let _ = std::fs::remove_file(&path);
        let _ = std::fs::remove_file(path.with_extension("sqlite3-wal"));
        let _ = std::fs::remove_file(path.with_extension("sqlite3-shm"));
    }
}

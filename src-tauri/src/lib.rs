mod s3;

use s3::{S3Credentials, S3ListResponse, S3ObjectContent};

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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![s3_list_objects, s3_get_object])
        .run(tauri::generate_context!())
        .expect("error while running QuixPosKassenbuch");
}

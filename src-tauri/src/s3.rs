use hmac::{Hmac, Mac};
use reqwest::Client;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use time::{format_description::FormatItem, macros::format_description, OffsetDateTime};

type HmacSha256 = Hmac<Sha256>;

const EMPTY_PAYLOAD_HASH: &str =
    "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
const AMZ_DATE_FORMAT: &[FormatItem<'_>] =
    format_description!("[year][month][day]T[hour][minute][second]Z");
const DATE_STAMP_FORMAT: &[FormatItem<'_>] = format_description!("[year][month][day]");

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct S3Credentials {
    pub bucket: String,
    pub region: String,
    #[serde(default)]
    #[allow(dead_code)]
    pub role: Option<String>,
    pub access_key_id: String,
    pub secret_access_key: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct S3ObjectSummary {
    pub key: String,
    pub last_modified: String,
    pub size: u64,
    pub etag: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct S3ListResponse {
    pub bucket: String,
    pub prefix: String,
    pub effective_region: String,
    pub objects: Vec<S3ObjectSummary>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct S3ObjectContent {
    pub key: String,
    pub content: String,
    pub content_type: String,
    pub size: usize,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NormalizedTarget {
    pub bucket: String,
    pub prefix: String,
    pub region: String,
}

pub fn normalize_target(creds: &S3Credentials) -> Result<NormalizedTarget, String> {
    let raw = creds.bucket.trim();
    if raw.is_empty() {
        return Err("S3 bucket name is empty".to_string());
    }
    let stripped = raw
        .strip_prefix("s3://")
        .or_else(|| raw.strip_prefix("S3://"))
        .unwrap_or(raw)
        .trim_matches('/');

    let (bucket, prefix) = match stripped.split_once('/') {
        Some((b, rest)) => {
            let trimmed_prefix = rest.trim_matches('/');
            let normalized_prefix = if trimmed_prefix.is_empty() {
                String::new()
            } else {
                format!("{trimmed_prefix}/")
            };
            (b.trim().to_string(), normalized_prefix)
        }
        None => (stripped.trim().to_string(), String::new()),
    };

    if bucket.is_empty() {
        return Err(format!("Invalid S3 bucket value: '{raw}'"));
    }

    let region = creds.region.trim();
    let region = if region.is_empty() {
        "eu-central-1".to_string()
    } else {
        region.to_string()
    };

    if creds.access_key_id.trim().is_empty() {
        return Err("S3 accessKeyId is empty".to_string());
    }
    if creds.secret_access_key.trim().is_empty() {
        return Err("S3 secretAccessKey is empty".to_string());
    }

    Ok(NormalizedTarget {
        bucket,
        prefix,
        region,
    })
}

pub fn rfc3986_encode(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for byte in input.as_bytes() {
        let is_unreserved = byte.is_ascii_alphanumeric()
            || matches!(*byte, b'-' | b'_' | b'.' | b'~');
        if is_unreserved {
            out.push(*byte as char);
        } else {
            out.push_str(&format!("%{:02X}", byte));
        }
    }
    out
}

pub fn encode_s3_key_uri(key: &str) -> String {
    if key.is_empty() {
        return "/".to_string();
    }
    let encoded = key
        .split('/')
        .map(rfc3986_encode)
        .collect::<Vec<_>>()
        .join("/");
    format!("/{encoded}")
}

fn sha256_hex(data: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(data);
    hex::encode(hasher.finalize())
}

fn hmac_sha256(key: &[u8], data: &[u8]) -> Result<Vec<u8>, String> {
    let mut mac = HmacSha256::new_from_slice(key)
        .map_err(|e| format!("HMAC initialization failed: {e}"))?;
    mac.update(data);
    Ok(mac.finalize().into_bytes().to_vec())
}

fn build_sigv4_headers(
    host: &str,
    region: &str,
    access_key_id: &str,
    secret_access_key: &str,
    canonical_uri: &str,
    query_params: &[(String, String)],
    now: OffsetDateTime,
) -> Result<(String, String, String, String), String> {
    let amz_date = now
        .format(AMZ_DATE_FORMAT)
        .map_err(|e| format!("Failed to format amz_date: {e}"))?;
    let date_stamp = now
        .format(DATE_STAMP_FORMAT)
        .map_err(|e| format!("Failed to format date_stamp: {e}"))?;

    let mut encoded_params: Vec<(String, String)> = query_params
        .iter()
        .map(|(k, v)| (rfc3986_encode(k), rfc3986_encode(v)))
        .collect();
    encoded_params.sort();

    let canonical_query = encoded_params
        .iter()
        .map(|(k, v)| format!("{k}={v}"))
        .collect::<Vec<_>>()
        .join("&");

    let canonical_headers = format!(
        "host:{host}\nx-amz-content-sha256:{EMPTY_PAYLOAD_HASH}\nx-amz-date:{amz_date}\n"
    );
    let signed_headers = "host;x-amz-content-sha256;x-amz-date";

    let canonical_request = format!(
        "GET\n{canonical_uri}\n{canonical_query}\n{canonical_headers}\n{signed_headers}\n{EMPTY_PAYLOAD_HASH}"
    );
    let canonical_request_hash = sha256_hex(canonical_request.as_bytes());
    let credential_scope = format!("{date_stamp}/{region}/s3/aws4_request");
    let string_to_sign = format!(
        "AWS4-HMAC-SHA256\n{amz_date}\n{credential_scope}\n{canonical_request_hash}"
    );

    let k_date = hmac_sha256(
        format!("AWS4{}", secret_access_key.trim()).as_bytes(),
        date_stamp.as_bytes(),
    )?;
    let k_region = hmac_sha256(&k_date, region.as_bytes())?;
    let k_service = hmac_sha256(&k_region, b"s3")?;
    let k_signing = hmac_sha256(&k_service, b"aws4_request")?;
    let signature = hex::encode(hmac_sha256(&k_signing, string_to_sign.as_bytes())?);

    let authorization = format!(
        "AWS4-HMAC-SHA256 Credential={}/{}, SignedHeaders={}, Signature={}",
        access_key_id.trim(),
        credential_scope,
        signed_headers,
        signature
    );

    Ok((amz_date, EMPTY_PAYLOAD_HASH.to_string(), authorization, canonical_query))
}

fn s3_host(bucket: &str, region: &str) -> String {
    format!("{bucket}.s3.{region}.amazonaws.com")
}

async fn signed_get_once(
    client: &Client,
    bucket: &str,
    region: &str,
    creds: &S3Credentials,
    canonical_uri: &str,
    query_params: &[(String, String)],
) -> Result<(reqwest::StatusCode, reqwest::header::HeaderMap, Vec<u8>), String> {
    let host = s3_host(bucket, region);
    let (amz_date, payload_hash, authorization, canonical_query) = build_sigv4_headers(
        &host,
        region,
        &creds.access_key_id,
        &creds.secret_access_key,
        canonical_uri,
        query_params,
        OffsetDateTime::now_utc(),
    )?;

    let url = if canonical_query.is_empty() {
        format!("https://{host}{canonical_uri}")
    } else {
        format!("https://{host}{canonical_uri}?{canonical_query}")
    };

    let response = client
        .get(&url)
        .header("host", &host)
        .header("x-amz-date", &amz_date)
        .header("x-amz-content-sha256", &payload_hash)
        .header("authorization", &authorization)
        .send()
        .await
        .map_err(|e| format!("Network error contacting S3 ({host}): {e}"))?;

    let status = response.status();
    let headers = response.headers().clone();
    let bytes = response
        .bytes()
        .await
        .map_err(|e| format!("Failed reading S3 response body: {e}"))?
        .to_vec();

    Ok((status, headers, bytes))
}

fn detect_redirect_region(
    headers: &reqwest::header::HeaderMap,
    body_text: &str,
    current_region: &str,
) -> Option<String> {
    if let Some(val) = headers.get("x-amz-bucket-region") {
        if let Ok(r) = val.to_str() {
            let trimmed = r.trim();
            if !trimmed.is_empty() && trimmed != current_region {
                return Some(trimmed.to_string());
            }
        }
    }
    if let Some(r) = extract_xml_tag(body_text, "Region") {
        let trimmed = r.trim();
        if !trimmed.is_empty() && trimmed != current_region {
            return Some(trimmed.to_string());
        }
    }
    None
}

async fn signed_get_with_region_retry(
    client: &Client,
    bucket: &str,
    region: &str,
    creds: &S3Credentials,
    canonical_uri: &str,
    query_params: &[(String, String)],
) -> Result<(String, reqwest::header::HeaderMap, Vec<u8>), String> {
    let (status, headers, bytes) =
        signed_get_once(client, bucket, region, creds, canonical_uri, query_params).await?;

    if status.is_success() {
        return Ok((region.to_string(), headers, bytes));
    }

    let body_text = String::from_utf8_lossy(&bytes);
    if (status.as_u16() == 301 || status.as_u16() == 400)
        && detect_redirect_region(&headers, &body_text, region).is_some()
    {
        let new_region = detect_redirect_region(&headers, &body_text, region).unwrap();
        eprintln!(
            "[QuixPosKassenbuch/s3] Bucket '{bucket}' redirected from region '{region}' to '{new_region}'; retrying."
        );
        let (retry_status, retry_headers, retry_bytes) =
            signed_get_once(client, bucket, &new_region, creds, canonical_uri, query_params)
                .await?;
        if retry_status.is_success() {
            return Ok((new_region, retry_headers, retry_bytes));
        }
        let retry_text = String::from_utf8_lossy(&retry_bytes);
        return Err(format_s3_error(retry_status.as_u16(), &retry_text));
    }

    Err(format_s3_error(status.as_u16(), &body_text))
}

pub fn format_s3_error(status: u16, body: &str) -> String {
    let code = extract_xml_tag(body, "Code").unwrap_or_default();
    let message = extract_xml_tag(body, "Message").unwrap_or_default();
    if !code.is_empty() || !message.is_empty() {
        format!("S3 HTTP {status} ({code}): {message}")
    } else {
        let preview: String = body.chars().take(240).collect();
        format!("S3 HTTP {status}: {}", preview.trim())
    }
}

fn extract_timestamp_from_key(key: &str) -> Option<String> {
    let filename = key.rsplit('/').next().unwrap_or(key);
    let bytes = filename.as_bytes();
    for i in 0..bytes.len() {
        if bytes[i] != b'_' {
            continue;
        }
        let s = &filename[i + 1..];
        let sb = s.as_bytes();
        if sb.len() < 16 || sb[8] != b'T' {
            continue;
        }
        if !sb[0..8].iter().all(|b| b.is_ascii_digit())
            || !sb[9..15].iter().all(|b| b.is_ascii_digit())
        {
            continue;
        }
        if sb.len() >= 19
            && sb[15..18].iter().all(|b| b.is_ascii_digit())
            && (sb[18] == b'Z' || sb[18] == b'z')
        {
            return Some(format!(
                "{}-{}-{}T{}:{}:{}.{}Z",
                &s[0..4],
                &s[4..6],
                &s[6..8],
                &s[9..11],
                &s[11..13],
                &s[13..15],
                &s[15..18]
            ));
        }
        if sb[15] == b'Z' || sb[15] == b'z' {
            return Some(format!(
                "{}-{}-{}T{}:{}:{}.000Z",
                &s[0..4],
                &s[4..6],
                &s[6..8],
                &s[9..11],
                &s[11..13],
                &s[13..15]
            ));
        }
    }
    None
}

pub async fn list_objects(creds: &S3Credentials) -> Result<S3ListResponse, String> {
    let target = normalize_target(creds)?;
    let client = Client::builder()
        .build()
        .map_err(|e| format!("Failed creating HTTP client: {e}"))?;

    let mut effective_region = target.region.clone();
    let mut objects = Vec::new();
    let mut continuation_token: Option<String> = None;

    for _page in 0..50 {
        let mut params = vec![
            ("list-type".to_string(), "2".to_string()),
            ("max-keys".to_string(), "1000".to_string()),
        ];
        if !target.prefix.is_empty() {
            params.push(("prefix".to_string(), target.prefix.clone()));
        }
        if let Some(ref token) = continuation_token {
            params.push(("continuation-token".to_string(), token.clone()));
        }

        let (used_region, _headers, bytes) = signed_get_with_region_retry(
            &client,
            &target.bucket,
            &effective_region,
            creds,
            "/",
            &params,
        )
        .await?;
        effective_region = used_region;

        let xml = String::from_utf8_lossy(&bytes);
        let parsed = parse_list_objects_v2_xml(&xml)?;
        objects.extend(parsed.objects);

        if parsed.is_truncated {
            if let Some(next_token) = parsed.next_continuation_token {
                continuation_token = Some(next_token);
                continue;
            }
        }
        break;
    }

    // Sort newest first by embedded document timestamp (falling back to S3 LastModified), then key desc.
    objects.sort_by(|a, b| {
        let a_ts = extract_timestamp_from_key(&a.key);
        let b_ts = extract_timestamp_from_key(&b.key);
        let a_eff = a_ts.as_deref().unwrap_or(&a.last_modified);
        let b_eff = b_ts.as_deref().unwrap_or(&b.last_modified);
        b_eff.cmp(a_eff).then_with(|| b.key.cmp(&a.key))
    });

    Ok(S3ListResponse {
        bucket: target.bucket,
        prefix: target.prefix,
        effective_region,
        objects,
    })
}

pub async fn get_object(creds: &S3Credentials, key: &str) -> Result<S3ObjectContent, String> {
    let target = normalize_target(creds)?;
    let trimmed_key = key.trim();
    if trimmed_key.is_empty() {
        return Err("Object key is empty".to_string());
    }

    let client = Client::builder()
        .build()
        .map_err(|e| format!("Failed creating HTTP client: {e}"))?;

    let canonical_uri = encode_s3_key_uri(trimmed_key);
    let (_used_region, headers, bytes) = signed_get_with_region_retry(
        &client,
        &target.bucket,
        &target.region,
        creds,
        &canonical_uri,
        &[],
    )
    .await?;

    let content_type = headers
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("text/plain; charset=utf-8")
        .to_string();

    let size = bytes.len();
    let content = String::from_utf8_lossy(&bytes).into_owned();

    Ok(S3ObjectContent {
        key: trimmed_key.to_string(),
        content,
        content_type,
        size,
    })
}

#[derive(Debug, PartialEq, Eq)]
pub struct ParsedListPage {
    pub objects: Vec<S3ObjectSummary>,
    pub is_truncated: bool,
    pub next_continuation_token: Option<String>,
}

pub fn parse_list_objects_v2_xml(xml: &str) -> Result<ParsedListPage, String> {
    let mut objects = Vec::new();
    let mut cursor = xml;

    while let Some(start_idx) = cursor.find("<Contents>") {
        let after_start = &cursor[start_idx + "<Contents>".len()..];
        let Some(end_idx) = after_start.find("</Contents>") else {
            return Err("Malformed S3 ListObjectsV2 XML: unclosed <Contents>".to_string());
        };
        let block = &after_start[..end_idx];

        if let Some(key) = extract_xml_tag(block, "Key") {
            let last_modified = extract_xml_tag(block, "LastModified").unwrap_or_default();
            let size = extract_xml_tag(block, "Size")
                .and_then(|s| s.trim().parse::<u64>().ok())
                .unwrap_or(0);
            let etag = extract_xml_tag(block, "ETag")
                .unwrap_or_default()
                .trim_matches('"')
                .to_string();

            objects.push(S3ObjectSummary {
                key,
                last_modified,
                size,
                etag,
            });
        }

        cursor = &after_start[end_idx + "</Contents>".len()..];
    }

    let is_truncated = extract_xml_tag(xml, "IsTruncated")
        .map(|v| v.trim().eq_ignore_ascii_case("true"))
        .unwrap_or(false);
    let next_continuation_token =
        extract_xml_tag(xml, "NextContinuationToken").filter(|v| !v.is_empty());

    Ok(ParsedListPage {
        objects,
        is_truncated,
        next_continuation_token,
    })
}

fn extract_xml_tag(xml: &str, tag: &str) -> Option<String> {
    let open = format!("<{tag}>");
    let close = format!("</{tag}>");
    let start = xml.find(&open)? + open.len();
    let rest = &xml[start..];
    let end = rest.find(&close)?;
    Some(unescape_xml(&rest[..end]))
}

fn unescape_xml(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut chars = input.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '&' {
            let mut entity = String::new();
            let mut closed = false;
            for ec in chars.by_ref() {
                if ec == ';' {
                    closed = true;
                    break;
                }
                entity.push(ec);
                if entity.len() > 12 {
                    break;
                }
            }
            if closed {
                match entity.as_str() {
                    "amp" => out.push('&'),
                    "lt" => out.push('<'),
                    "gt" => out.push('>'),
                    "quot" => out.push('"'),
                    "apos" => out.push('\''),
                    other if other.starts_with("#x") || other.starts_with("#X") => {
                        if let Ok(code) = u32::from_str_radix(&other[2..], 16) {
                            if let Some(ch) = char::from_u32(code) {
                                out.push(ch);
                                continue;
                            }
                        }
                        out.push('&');
                        out.push_str(other);
                        out.push(';');
                    }
                    other if other.starts_with('#') => {
                        if let Ok(code) = other[1..].parse::<u32>() {
                            if let Some(ch) = char::from_u32(code) {
                                out.push(ch);
                                continue;
                            }
                        }
                        out.push('&');
                        out.push_str(other);
                        out.push(';');
                    }
                    other => {
                        out.push('&');
                        out.push_str(other);
                        out.push(';');
                    }
                }
            } else {
                out.push('&');
                out.push_str(&entity);
            }
        } else {
            out.push(c);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use time::macros::datetime;

    #[test]
    fn normalizes_bucket_and_prefix() {
        let creds = S3Credentials {
            bucket: "s3://my-backup-bucket/store-01/".to_string(),
            region: "eu-central-1".to_string(),
            role: Some("read-only".to_string()),
            access_key_id: "AKIAEXAMPLE".to_string(),
            secret_access_key: "secret".to_string(),
        };
        let target = normalize_target(&creds).unwrap();
        assert_eq!(target.bucket, "my-backup-bucket");
        assert_eq!(target.prefix, "store-01/");
        assert_eq!(target.region, "eu-central-1");

        let bare = S3Credentials {
            bucket: "quixposbackup1".to_string(),
            region: "eu-central-1".to_string(),
            role: Some("read-only".to_string()),
            access_key_id: "AKIAEXAMPLE".to_string(),
            secret_access_key: "secret".to_string(),
        };
        let target2 = normalize_target(&bare).unwrap();
        assert_eq!(target2.bucket, "quixposbackup1");
        assert_eq!(target2.prefix, "");
    }

    #[test]
    fn encodes_s3_keys_rfc3986() {
        assert_eq!(
            encode_s3_key_uri("store 1/receipt_20261121T073000000Z.txt"),
            "/store%201/receipt_20261121T073000000Z.txt"
        );
    }

    #[test]
    fn signs_sigv4_deterministically() {
        let now = datetime!(2026-11-21 07:30:00 UTC);
        let (amz_date, payload_hash, auth, query) = build_sigv4_headers(
            "example-bucket.s3.eu-central-1.amazonaws.com",
            "eu-central-1",
            "AKIAIOSFODNN7EXAMPLE",
            "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
            "/",
            &[
                ("list-type".to_string(), "2".to_string()),
                ("max-keys".to_string(), "1000".to_string()),
            ],
            now,
        )
        .unwrap();

        assert_eq!(amz_date, "20261121T073000Z");
        assert_eq!(payload_hash, EMPTY_PAYLOAD_HASH);
        assert_eq!(query, "list-type=2&max-keys=1000");
        assert!(auth.starts_with(
            "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20261121/eu-central-1/s3/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature="
        ));
        let sig = auth.rsplit("Signature=").next().unwrap();
        assert_eq!(sig.len(), 64);
    }

    #[test]
    fn parses_list_objects_v2_xml_with_entities_and_pagination() {
        let xml = r#"<?xml version="1.0" encoding="UTF-8"?>
<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
  <Name>quixposbackup1</Name>
  <IsTruncated>true</IsTruncated>
  <NextContinuationToken>tok/abc+123==&amp;next</NextContinuationToken>
  <Contents>
    <Key>receipt_20261121T070000123Z.txt</Key>
    <LastModified>2026-11-21T07:00:00.123Z</LastModified>
    <ETag>&quot;abc123&quot;</ETag>
    <Size>2048</Size>
  </Contents>
  <Contents>
    <Key>settings_20261121T065900000Z.txt</Key>
    <LastModified>2026-11-21T06:59:00.000Z</LastModified>
    <ETag>&quot;def456&quot;</ETag>
    <Size>4096</Size>
  </Contents>
</ListBucketResult>"#;

        let page = parse_list_objects_v2_xml(xml).unwrap();
        assert!(page.is_truncated);
        assert_eq!(
            page.next_continuation_token.as_deref(),
            Some("tok/abc+123==&next")
        );
        assert_eq!(page.objects.len(), 2);
        assert_eq!(page.objects[0].key, "receipt_20261121T070000123Z.txt");
        assert_eq!(page.objects[0].etag, "abc123");
        assert_eq!(page.objects[0].size, 2048);
        assert_eq!(page.objects[1].key, "settings_20261121T065900000Z.txt");
    }

    #[test]
    fn extracts_s3_error_xml() {
        let body = "<Error><Code>AccessDenied</Code><Message>Access Denied</Message></Error>";
        assert_eq!(
            format_s3_error(403, body),
            "S3 HTTP 403 (AccessDenied): Access Denied"
        );
    }
}

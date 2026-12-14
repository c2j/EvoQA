//! 插件侧的状态与规则：资产、远端目录、血缘账本，以及从 EvoQA mock 层原样搬过来的
//! 判定逻辑（脱敏门禁、三方冲突、清理阈值）。
//!
//! 状态存进 `system.init` 给的 `data_dir`，不在插件根里——插件根属于安装包，
//! 重新挂载会整目录换掉。导出正文则是唯一写进 `web_dir/exports` 的东西，见
//! [`crate::export`] 里对这条约定的说明。

use serde_json::{json, Value};
use std::fs;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

/// 由 `plugin/tools/export-seed.mts` 从 EvoQA 的 mock 夹具生成，编译期内嵌，
/// 所以装出去的包不需要再找一个运行时才存在的数据目录。
pub const SEED: &str = include_str!("../../seed/state.seed.json");

/// 影响行数超过它就要求人工确认——EvoQA mock 层的 `maxThreshold` 是 2。
pub const LEDGER_THRESHOLD: usize = 2;

pub type RpcError = (i64, String);

pub const INVALID_PARAMS: i64 = -32602;
pub const INTERNAL_ERROR: i64 = -32603;
pub const NOT_FOUND: i64 = -32004;
/// 业务拒绝（未确认的超阈值清理），和"参数不对"区分开，页面按不同文案显示。
pub const REJECTED: i64 = -32001;

#[inline]
fn s(value: &Value, key: &str) -> String {
    value
        .get(key)
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string()
}

#[inline]
fn n(value: &Value, key: &str) -> i64 {
    value.get(key).and_then(Value::as_i64).unwrap_or_default()
}

/// UTC 的 `YYYY-MM-DD HH:MM:SS`，对齐 EvoQA 里的
/// `new Date().toISOString().slice(0, 19).replace('T', ' ')`。
pub fn now_stamp() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_secs() as i64)
        .unwrap_or_default();
    let (year, month, day) = civil_from_days(secs.div_euclid(86_400));
    let time = secs.rem_euclid(86_400);
    format!(
        "{year:04}-{month:02}-{day:02} {:02}:{:02}:{:02}",
        time / 3600,
        (time % 3600) / 60,
        time % 60
    )
}

/// Howard Hinnant 的 civil_from_days：没有 chrono 也要把 epoch 秒变成日期。
fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (if m <= 2 { y + 1 } else { y }, m as u32, d as u32)
}

#[derive(Debug)]
pub struct Store {
    pub assets: Vec<Value>,
    pub remote: Vec<Value>,
    pub runs: Vec<Value>,
    /// 本次 `rpc.invoke` 里被改动的视图，用于决定往哪个 topic 推 `event.emit`。
    pub touched: Vec<&'static str>,
    /// 上一份 `state.json` 读不出可用状态、被回退成种子时的说明，只读视图把它带给页面。
    /// 只有 [`Store::open`] 会填；从种子或 `reset` 出来的实例都是 `None`。
    pub recovery: Option<Value>,
}

fn state_path(data_dir: &Path) -> std::path::PathBuf {
    data_dir.join("state.json")
}

impl Store {
    /// 有可用的 `state.json` 就读它（卸载重装后状态还在），否则从内嵌种子起步。
    ///
    /// "读不出可用状态"有三种：读不动、不是合法 JSON、形状不符。三种**统一成回退到
    /// 种子但留下痕迹**，不再一边静默一边硬报错：
    /// 旧文件改名成 `state.corrupt.json` 留着（不删，用户还能自己捞），
    /// stderr 记一行（宿主流进 `~/.evobuddy/logs/plugin-<id>.log`），
    /// 回退说明挂进 [`Store::recovery`] 由只读视图带给页面。
    pub fn open(data_dir: &Path) -> Result<Self, RpcError> {
        let path = state_path(data_dir);
        let broken = match fs::read_to_string(&path) {
            Ok(text) => match serde_json::from_str::<Value>(&text) {
                Ok(value) => match Self::from_value(&value) {
                    Some(store) => return Ok(store),
                    None => "不是可识别的插件状态（缺 assets/remoteCatalog/runs 数组）".to_string(),
                },
                Err(e) => format!("不是合法 JSON：{e}"),
            },
            // 首次运行没有这个文件，是正常路径；"有文件但读不动"才算残骸。
            Err(e) if path.exists() => format!("读不出来：{e}"),
            Err(_) => String::new(),
        };
        let seed: Value = serde_json::from_str(SEED)
            .map_err(|e| (INTERNAL_ERROR, format!("内嵌种子坏了: {e}")))?;
        let mut store =
            Self::from_value(&seed).ok_or((INTERNAL_ERROR, "内嵌种子缺字段".to_string()))?;
        if broken.is_empty() {
            store.save(data_dir)?;
            return Ok(store);
        }
        store.recovery = Some(Self::quarantine(&path, &broken));
        store.save(data_dir)?;
        Ok(store)
    }

    pub(crate) fn from_value(value: &Value) -> Option<Self> {
        Some(Store {
            assets: value.get("assets")?.as_array()?.clone(),
            remote: value.get("remoteCatalog")?.as_array()?.clone(),
            runs: value.get("runs")?.as_array()?.clone(),
            touched: Vec::new(),
            recovery: None,
        })
    }

    /// 把坏掉的状态文件挪成 `state.corrupt.json`（**改名不删除**），返回回退说明。
    /// 同一时刻只留最近一份：再坏一次会覆盖上一次的残骸，这是插件的 data_dir，
    /// 不是账本——真要留历史得先有版本化的备份策略，那属于 S2.4 之后。
    ///
    /// 挪不动也照样回退：残骸保不住这件事本身写进说明，不让插件因为一次 rename
    /// 失败就卡在"读不出状态"上——那时用户既看不到数据也做不了任何操作。
    fn quarantine(path: &Path, reason: &str) -> Value {
        let remnant = path.with_extension("corrupt.json");
        let moved = fs::rename(path, &remnant);
        eprintln!(
            "[evoqa-assets] {} {reason}，已回退到内嵌种子；残骸{}",
            path.display(),
            match &moved {
                Ok(()) => format!("留在 {}", remnant.display()),
                Err(e) => format!("没能保住（rename 失败: {e}）"),
            }
        );
        json!({
            "reason": reason,
            "remnant": if moved.is_ok() { remnant.display().to_string() } else { String::new() },
            "saved": moved.is_ok(),
            "hint": "旧改动没被删：可以从残骸里手工合并，或点「重置为种子」正式重来"
        })
    }

    /// 先写临时文件再 rename：宿主随时可能被杀，半个 `state.json` 会让下次启动读不出状态。
    pub fn save(&self, data_dir: &Path) -> Result<(), RpcError> {
        fs::create_dir_all(data_dir)
            .map_err(|e| (INTERNAL_ERROR, format!("无法创建 {}: {e}", data_dir.display())))?;
        let body = json!({
            "savedAt": now_stamp(),
            "assets": self.assets,
            "remoteCatalog": self.remote,
            "runs": self.runs,
        });
        let text = serde_json::to_string_pretty(&body)
            .map_err(|e| (INTERNAL_ERROR, format!("序列化失败: {e}")))?;
        let path = state_path(data_dir);
        let tmp = path.with_extension("json.tmp");
        fs::write(&tmp, text.as_bytes())
            .map_err(|e| (INTERNAL_ERROR, format!("无法写 {}: {e}", tmp.display())))?;
        fs::rename(&tmp, &path)
            .map_err(|e| (INTERNAL_ERROR, format!("无法替换 {}: {e}", path.display())))?;
        Ok(())
    }

    pub fn reset(data_dir: &Path) -> Result<Self, RpcError> {
        let _ = fs::remove_file(state_path(data_dir));
        Self::open(data_dir)
    }

    fn asset_index(&self, asset_id: &str) -> Option<usize> {
        self.assets.iter().position(|a| s(a, "assetId") == asset_id)
    }

    fn require_asset(&mut self, asset_id: &str) -> Result<usize, RpcError> {
        self.asset_index(asset_id)
            .ok_or((NOT_FOUND, format!("未找到资产 {asset_id}")))
    }

    // ---------------------------------------------------------------- 资产视图

    pub fn list_assets(&self) -> Value {
        json!({ "assets": self.assets })
    }

    pub fn list_remote(&self) -> Value {
        json!({ "remote": self.remote })
    }

    /// `IAssetSyncService.updateLocalAssetPayload`：已同步的资产一改就变"本地已改"。
    pub fn save_payload(&mut self, asset_id: &str, payload_text: &str) -> Result<Value, RpcError> {
        let idx = self.require_asset(asset_id)?;
        self.assets[idx]["payloadText"] = json!(payload_text);
        if s(&self.assets[idx], "syncState") == "synced" {
            self.assets[idx]["syncState"] = json!("modified");
        }
        self.assets[idx]["updatedAt"] = json!(now_stamp());
        self.touched.push("assets");
        Ok(self.assets[idx].clone())
    }

    /// `publishToObs`：先过脱敏门禁，再做三方冲突判定，最后同时推进本地与远端版本。
    pub fn publish(
        &mut self,
        asset_id: &str,
        changelog: &str,
        force_merge: bool,
    ) -> Result<Value, RpcError> {
        let idx = self.require_asset(asset_id)?;
        let issues = sanitization_issues(&s(&self.assets[idx], "payloadText"));
        if !issues.is_empty() {
            return Ok(json!({ "status": "sanitization_blocked", "sanitizationIssues": issues }));
        }

        let remote_idx = self.remote.iter().position(|r| s(r, "assetId") == asset_id);
        let base = n(&self.assets[idx], "baseVersion");
        if let Some(r) = remote_idx {
            let latest = n(&self.remote[r], "latestVersion");
            if base > 0 && base < latest && !force_merge {
                self.assets[idx]["syncState"] = json!("conflict");
                self.touched.push("assets");
                return Ok(json!({
                    "status": "conflict",
                    "remoteVersion": latest,
                    "remoteAuthor": s(&self.remote[r], "author"),
                    "remoteChangelog": s(&self.remote[r], "changelog"),
                    "remotePayload": s(&self.remote[r], "remotePayloadPreview"),
                }));
            }
        }

        let next = match remote_idx {
            Some(r) => n(&self.remote[r], "latestVersion") + 1,
            None => n(&self.assets[idx], "version"),
        };
        let stamp = now_stamp();
        let author = s(&self.assets[idx], "author");
        let payload = s(&self.assets[idx], "payloadText");
        let deps = self.assets[idx]["dependencies"]
            .as_array()
            .map(|items| items.len())
            .unwrap_or_default();
        let (kind, name, system_domain) = (
            s(&self.assets[idx], "kind"),
            s(&self.assets[idx], "name"),
            s(&self.assets[idx], "systemDomain"),
        );

        self.assets[idx]["version"] = json!(next);
        self.assets[idx]["baseVersion"] = json!(next);
        self.assets[idx]["syncState"] = json!("synced");
        self.assets[idx]["updatedAt"] = json!(stamp);

        let note = if changelog.trim().is_empty() {
            match remote_idx {
                Some(_) => "更新完善资产内容",
                None => "首次提炼上传至团队 OBS 资产库",
            }
        } else {
            changelog.trim()
        };
        match remote_idx {
            Some(r) => {
                self.remote[r]["latestVersion"] = json!(next);
                self.remote[r]["author"] = json!(author);
                self.remote[r]["publishedAt"] = json!(stamp);
                self.remote[r]["changelog"] = json!(note);
                self.remote[r]["remotePayloadPreview"] = json!(payload);
            }
            None => self.remote.insert(
                0,
                json!({
                    "assetId": asset_id,
                    "kind": kind,
                    "name": name,
                    "systemDomain": system_domain,
                    "latestVersion": next,
                    "author": author,
                    "publishedAt": stamp,
                    "changelog": note,
                    "depsCount": deps,
                    "remotePayloadPreview": payload,
                }),
            ),
        }
        self.touched.push("assets");
        Ok(json!({ "status": "published", "publishedVersion": next }))
    }

    /// `pullFromObs`：本地已有就覆盖内容，没有就以 `obs_downloaded` 新增一条。
    pub fn pull(&mut self, asset_id: &str) -> Result<Value, RpcError> {
        let r = self
            .remote
            .iter()
            .position(|item| s(item, "assetId") == asset_id)
            .ok_or((NOT_FOUND, format!("OBS 中未找到 {asset_id}")))?;
        let payload = s(&self.remote[r], "remotePayloadPreview");
        let latest = n(&self.remote[r], "latestVersion");
        let published_at = s(&self.remote[r], "publishedAt");
        let deps = match self.asset_index(asset_id) {
            Some(idx) => {
                self.assets[idx]["payloadText"] = json!(payload);
                self.assets[idx]["version"] = json!(latest);
                self.assets[idx]["baseVersion"] = json!(latest);
                self.assets[idx]["syncState"] = json!("synced");
                self.assets[idx]["updatedAt"] = json!(published_at);
                self.assets[idx]["dependencies"]
                    .as_array()
                    .map(|items| items.iter().filter_map(|d| d.get("assetId")).map(|v| v.as_str().unwrap_or_default().to_string()).collect::<Vec<_>>())
                    .unwrap_or_default()
            }
            None => {
                let kind = s(&self.remote[r], "kind");
                let (name, system_domain, changelog, author) = (
                    s(&self.remote[r], "name"),
                    s(&self.remote[r], "systemDomain"),
                    s(&self.remote[r], "changelog"),
                    s(&self.remote[r], "author"),
                );
                self.assets.insert(
                    0,
                    json!({
                        "assetId": asset_id,
                        "kind": kind,
                        "name": name,
                        "systemDomain": system_domain,
                        "description": changelog,
                        "format": if kind == "flow" { "ts" } else { "yaml" },
                        "version": latest,
                        "baseVersion": latest,
                        "syncState": "synced",
                        "origin": "obs_downloaded",
                        "author": author,
                        "updatedAt": published_at,
                        "payloadText": payload,
                        "dependencies": [],
                    }),
                );
                Vec::new()
            }
        };
        self.touched.push("assets");
        Ok(json!({ "pulledDeps": deps }))
    }

    // ---------------------------------------------------------------- 账本视图

    /// `listUncleanedRuns`：只报还有残留的批次，按开始时间倒序。
    pub fn list_uncleaned(&self) -> Value {
        let mut rows: Vec<Value> = self
            .runs
            .iter()
            .filter_map(|run| {
                let pending: Vec<&Value> = run["entries"]
                    .as_array()?
                    .iter()
                    .filter(|e| !e.get("cleaned").and_then(Value::as_bool).unwrap_or(false))
                    .collect();
                if pending.is_empty() {
                    return None;
                }
                Some(json!({
                    "runId": s(run, "runId"),
                    "scenarioId": s(run, "scenarioId"),
                    "scenarioTitle": s(run, "scenarioTitle"),
                    "envName": s(run, "envName"),
                    "status": s(run, "status"),
                    "uncleanedCount": pending.len(),
                    "createdAt": s(run, "startedAt"),
                    "entries": pending.iter().map(|e| (*e).clone()).collect::<Vec<_>>(),
                }))
            })
            .collect();
        rows.sort_by(|a, b| s(b, "createdAt").cmp(&s(a, "createdAt")));
        json!({ "runs": rows, "maxThreshold": LEDGER_THRESHOLD })
    }

    fn run_entries(&self, run_id: &str) -> Result<Vec<Value>, RpcError> {
        self.runs
            .iter()
            .find(|run| s(run, "runId") == run_id)
            .and_then(|run| run.get("entries"))
            .and_then(Value::as_array)
            .cloned()
            .ok_or((NOT_FOUND, format!("未找到 runId={run_id}")))
    }

    /// `previewCleanup`：清理是逆序执行的，所以预览按逆序给出 SQL。
    pub fn preview_cleanup(&self, run_id: &str) -> Result<Value, RpcError> {
        let mut uncleaned: Vec<Value> = self
            .run_entries(run_id)?
            .into_iter()
            .filter(|e| !e.get("cleaned").and_then(Value::as_bool).unwrap_or(false))
            .collect();
        uncleaned.reverse();
        Ok(json!({
            "runId": run_id,
            "totalAffectedRows": uncleaned.len(),
            "maxThreshold": LEDGER_THRESHOLD,
            "requiresConfirmation": uncleaned.len() > LEDGER_THRESHOLD,
            "sqlPreviews": uncleaned.iter().map(|e| json!(s(e, "teardownSql"))).collect::<Vec<_>>(),
        }))
    }

    /// `executeCleanup`：超过阈值而页面没有明确确认，就拒绝而不是默认执行。
    pub fn execute_cleanup(
        &mut self,
        run_id: &str,
        confirmed: bool,
    ) -> Result<Value, RpcError> {
        let run_idx = self
            .runs
            .iter()
            .position(|run| s(run, "runId") == run_id)
            .ok_or((NOT_FOUND, format!("未找到 runId={run_id}")))?;
        let uncleaned = self.runs[run_idx]["entries"]
            .as_array()
            .map(|items| {
                items
                    .iter()
                    .filter(|e| !e.get("cleaned").and_then(Value::as_bool).unwrap_or(false))
                    .count()
            })
            .unwrap_or_default();
        if uncleaned > LEDGER_THRESHOLD && !confirmed {
            return Err((
                REJECTED,
                "影响行数超过预设保护阈值，请人工复核 SQL 预览后确认清理".to_string(),
            ));
        }
        let stamp = now_stamp();
        if let Some(entries) = self.runs[run_idx]["entries"].as_array_mut() {
            for entry in entries.iter_mut() {
                if !entry.get("cleaned").and_then(Value::as_bool).unwrap_or(false) {
                    entry["cleaned"] = json!(true);
                    entry["cleanedAt"] = json!(stamp);
                }
            }
        }
        self.touched.push("ledger");
        Ok(json!({ "cleanedCount": uncleaned, "runId": run_id }))
    }
}

/// 上传 OBS 前的体检，逐条对应 `qa.mock.service.ts` 里的两个正则。
pub fn sanitization_issues(text: &str) -> Vec<String> {
    let mut issues = Vec::new();
    if has_internal_ip(text) {
        issues.push("检测到硬编码内网 IP（http://10.x.x.x），请先替换为 {{env.baseUrl}}".to_string());
    }
    if has_quoted_password(text) {
        issues.push("检测到疑似明文密码字段，请托管至 OS Keychain".to_string());
    }
    issues
}

/// `/http:\/\/10\.\d+\.\d+\.\d+/`
fn has_internal_ip(text: &str) -> bool {
    const NEEDLE: &str = "http://10.";
    let mut from = 0usize;
    while let Some(offset) = text[from..].find(NEEDLE) {
        if matches_octet_tail(text, from + offset + NEEDLE.len()) {
            return true;
        }
        from += offset + NEEDLE.len();
    }
    false
}

/// 从 `at` 起是否还有 `\d+.\d+.\d+`（三组数字，组间一个点）。
fn matches_octet_tail(text: &str, at: usize) -> bool {
    let bytes = text.as_bytes();
    let mut i = at;
    for group in 0..3 {
        let start = i;
        while i < bytes.len() && bytes[i].is_ascii_digit() {
            i += 1;
        }
        if i == start {
            return false;
        }
        if group == 2 {
            return true;
        }
        if i < bytes.len() && bytes[i] == b'.' {
            i += 1;
        } else {
            return false;
        }
    }
    false
}

/// `/password\s*[:=]\s*['"][^'"]+['"]/i`——注意 JS 原样要求两侧引号，
/// 不带引号的 `password: hunter2` 匹配不上，移植时保留这个口径。
fn has_quoted_password(text: &str) -> bool {
    let lower = text.to_lowercase();
    let bytes = lower.as_bytes();
    let mut from = 0usize;
    while let Some(offset) = lower[from..].find("password") {
        let mut i = from + offset + "password".len();
        i = skip_spaces(bytes, i);
        if i < bytes.len() && (bytes[i] == b':' || bytes[i] == b'=') {
            i = skip_spaces(bytes, i + 1);
            if i < bytes.len() && (bytes[i] == b'\'' || bytes[i] == b'"') {
                let start = i + 1;
                let mut j = start;
                while j < bytes.len() && bytes[j] != b'\'' && bytes[j] != b'"' {
                    j += 1;
                }
                if j > start && j < bytes.len() {
                    return true;
                }
            }
        }
        from = from + offset + "password".len();
    }
    false
}

fn skip_spaces(bytes: &[u8], mut i: usize) -> usize {
    while i < bytes.len() && matches!(bytes[i], b' ' | b'\t' | b'\n' | b'\r') {
        i += 1;
    }
    i
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "evoqa-plugin-{}-{tag}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn seed_matches_evoqa_fixtures() {
        let store = Store::from_value(&serde_json::from_str::<Value>(SEED).unwrap()).unwrap();
        assert_eq!(store.assets.len(), 4);
        assert_eq!(store.remote.len(), 2);
        // 只有 9F2A 还留着 3 条未清理，7C18 那条种子即已 cleaned。
        let rows = store.list_uncleaned()["runs"].as_array().unwrap().clone();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0]["runId"], json!("QA20261210_0815_9F2A"));
        assert_eq!(rows[0]["uncleanedCount"], json!(3));
        let preview = store.preview_cleanup("QA20261210_0815_9F2A").unwrap();
        assert_eq!(preview["requiresConfirmation"], json!(true));
        assert_eq!(
            preview["sqlPreviews"][0],
            json!("UPDATE t_order SET is_deleted = 1 WHERE order_id = 9048841;")
        );
    }

    #[test]
    fn shipped_seed_payloads_pass_the_sanitizer() {
        let store = Store::from_value(&serde_json::from_str::<Value>(SEED).unwrap()).unwrap();
        for asset in &store.assets {
            assert!(
                sanitization_issues(&s(asset, "payloadText")).is_empty(),
                "{} should not be blocked",
                s(asset, "assetId")
            );
        }
    }

    #[test]
    fn sanitizer_matches_the_two_js_rules() {
        assert!(sanitization_issues("await page.goto('http://10.20.30.40/api')").len() == 1);
        // 三组数字才算 IP：两组（版本号那类）不拦。
        assert!(sanitization_issues("host http://10.20/path").is_empty());
        assert!(sanitization_issues("password = \"p@ss1\"").len() == 1);
        assert!(sanitization_issues("PASSWORD:'x'").len() == 1);
        // JS 原式要求引号；无引号写法不在门禁内。
        assert!(sanitization_issues("password: hunter2").is_empty());
        assert_eq!(
            sanitization_issues("http://10.1.2.3 password:\"a\"").len(),
            2,
            "两条规则各自独立命中"
        );
    }

    #[test]
    fn a_corrupt_state_file_falls_back_to_the_seed_but_says_so() {
        let dir = temp_dir("corrupt");
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("state.json");
        fs::write(&path, "{ \"assets\": [").unwrap(); // 半个文件：写完就被杀的那种

        let store = Store::open(&dir).unwrap();
        assert_eq!(store.assets.len(), 4, "回退到种子，不是报错卡住");
        let notice = store.recovery.clone().expect("回退必须可见");
        assert!(notice["reason"].as_str().unwrap().contains("不是合法 JSON"));
        assert_eq!(notice["saved"], json!(true));
        assert!(notice["remnant"]
            .as_str()
            .unwrap()
            .ends_with("state.corrupt.json"));
        // 残骸留着而不是删掉：用户的手工改动不该被一次回退吃掉。
        assert_eq!(
            fs::read_to_string(path.with_extension("corrupt.json")).unwrap(),
            "{ \"assets\": ["
        );
        // 落盘的是能读的新状态，下一次 open 就干净了——提醒一次，不是每次。
        let parsed: Value = serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!(parsed["assets"].as_array().unwrap().len(), 4);
        drop(store);
        assert_eq!(Store::open(&dir).unwrap().recovery, None);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_wrong_shape_state_file_falls_back_the_same_way() {
        let dir = temp_dir("badshape");
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("state.json");
        fs::write(&path, "{\"assets\": \"不是数组\"}").unwrap();

        // 以前这条是硬错误「请用 system.reset 重来」，和"坏 JSON 静默回退"两套口径；
        // 现在统一成回退 + 可见，页面还能用，用户也知道发生了什么。
        let store = Store::open(&dir).unwrap();
        assert_eq!(store.assets.len(), 4);
        let notice = store.recovery.clone().expect("形状不符也要可见");
        assert!(notice["reason"].as_str().unwrap().contains("缺 assets"));
        assert_eq!(
            fs::read_to_string(path.with_extension("corrupt.json")).unwrap(),
            "{\"assets\": \"不是数组\"}"
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_fresh_data_dir_seeds_without_a_notice() {
        let dir = temp_dir("fresh");
        let store = Store::open(&dir).unwrap();
        assert_eq!(store.recovery, None, "首次运行不是异常，别吓用户");
        assert_eq!(store.assets.len(), 4);
        assert!(dir.join("state.json").is_file());
        assert!(!dir.join("state.corrupt.json").exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn publish_conflicts_then_merges_and_persists() {
        let dir = temp_dir("publish");
        let mut store = Store::open(&dir).unwrap();
        // scenario.order.vip_expired：本地 base v2 < 远端 v3，且 syncState 是 modified。
        let blocked = store
            .publish("scenario.order.vip_expired", "放宽轮询超时", false)
            .unwrap();
        assert_eq!(blocked["status"], json!("conflict"));
        assert_eq!(blocked["remoteVersion"], json!(3));
        assert_eq!(blocked["remoteAuthor"], json!("qa_wang"));
        // 宿主侧每次 rpc 之后都会 save；这里手动补上，才能验"落盘后再读"。
        store.save(&dir).unwrap();
        drop(store);

        let mut again = Store::open(&dir).unwrap();
        assert_eq!(
            again.assets[0]["syncState"],
            json!("conflict"),
            "冲突状态写进了 data_dir，不是只活在内存里"
        );
        let merged = again
            .publish("scenario.order.vip_expired", "合并发布", true)
            .unwrap();
        assert_eq!(merged["status"], json!("published"));
        assert_eq!(merged["publishedVersion"], json!(4));
        assert_eq!(again.remote[0]["latestVersion"], json!(4));
        assert_eq!(again.assets[0]["syncState"], json!("synced"));
        assert_eq!(again.assets[0]["version"], json!(4));

        // 首次发布的资产会新插一条远端目录。
        let first = again
            .publish("oracle.risk.timeout_rule", "补充判读口径", false)
            .unwrap();
        assert_eq!(first["publishedVersion"], json!(1));
        assert_eq!(again.remote.len(), 3);
        assert_eq!(again.remote[0]["assetId"], json!("oracle.risk.timeout_rule"));
        assert_eq!(again.remote[0]["changelog"], json!("补充判读口径"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn local_only_asset_becomes_modified_on_save() {
        let dir = temp_dir("save");
        let mut store = Store::open(&dir).unwrap();
        let touched = store
            .save_payload("fixture.order.vip_expired_user", "kind: fixture\n")
            .unwrap();
        assert_eq!(touched["syncState"], json!("modified"), "synced 一改就变本地已改");
        let still = store.save_payload("oracle.risk.timeout_rule", "# 规则\n").unwrap();
        assert_eq!(
            still["syncState"],
            json!("local_only"),
            "非 synced 的状态不因保存而改变"
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn cleanup_gate_refuses_then_cleans_and_sorts_out() {
        let dir = temp_dir("cleanup");
        let mut store = Store::open(&dir).unwrap();
        let err = store
            .execute_cleanup("QA20261210_0815_9F2A", false)
            .unwrap_err();
        assert_eq!(err.0, REJECTED);
        assert!(err.1.contains("阈值"));
        let done = store
            .execute_cleanup("QA20261210_0815_9F2A", true)
            .unwrap();
        assert_eq!(done["cleanedCount"], json!(3));
        assert_eq!(store.list_uncleaned()["runs"].as_array().unwrap().len(), 0);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn pull_adds_an_unknown_asset_as_obs_downloaded() {
        let dir = temp_dir("pull");
        let mut store = Store::open(&dir).unwrap();
        // scenario.refund.cross_region_audit 只在远端目录里，本地没有。
        let res = store.pull("scenario.refund.cross_region_audit").unwrap();
        assert_eq!(res["pulledDeps"], json!([]));
        assert_eq!(store.assets.len(), 5);
        assert_eq!(store.assets[0]["assetId"], json!("scenario.refund.cross_region_audit"));
        assert_eq!(store.assets[0]["origin"], json!("obs_downloaded"));
        assert_eq!(store.assets[0]["syncState"], json!("synced"));
        assert_eq!(store.assets[0]["version"], json!(4));
        // 已存在的资产只覆盖内容，并把依赖 ID 报回去。
        let again = store.pull("scenario.order.vip_expired").unwrap();
        assert_eq!(
            again["pulledDeps"],
            json!(["fixture.order.vip_expired_user", "flow.legacy.order_submit"])
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn stamp_is_utc_second_precision() {
        // 1700000000 -> 2023-11-14 22:13:20Z，跨年/跨月各取一点。
        assert_eq!(civil_from_days_days_are_stable(), true);
        let _ = now_stamp();
        assert_eq!(format_stamp(1_700_000_000), "2023-11-14 22:13:20");
        assert_eq!(format_stamp(1_583_020_800), "2020-03-01 00:00:00");
    }

    fn format_stamp(secs: i64) -> String {
        let (year, month, day) = civil_from_days(secs.div_euclid(86_400));
        let time = secs.rem_euclid(86_400);
        format!(
            "{year:04}-{month:02}-{day:02} {:02}:{:02}:{:02}",
            time / 3600,
            (time % 3600) / 60,
            time % 60
        )
    }

    fn civil_from_days_days_are_stable() -> bool {
        civil_from_days(0) == (1970, 1, 1)
    }
}

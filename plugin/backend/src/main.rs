//! EvoQA「资产与账本」插件的后端：一条 stdio NDJSON 循环，加上从 EvoQA mock 层
//! 搬过来的规则与状态。它不认识宿主，也不链 `eb-api`——除了这份管道和
//! `plugin.json`，它和宿主之间没有别的约定。

mod export;
mod store;

use export::Exporter;
use serde_json::{json, Map, Value};
use std::fs;
use std::io::{self, BufRead, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use store::Store;

/// 宿主用来标记"这个大参数在 spool 里"的那个键，镜像 `spool::REF_KEY`。
const REF_KEY: &str = "$eb_file";
/// 页面订阅的事件 topic。
const TOPIC: &str = "evoqa.changed";
const PLUGIN_VERSION: &str = env!("CARGO_PKG_VERSION");

fn write_frame(out: &Arc<Mutex<io::Stdout>>, frame: Value) {
    let mut guard = out.lock().unwrap();
    let _ = writeln!(guard, "{frame}");
    let _ = guard.flush();
}

/// 握手之后才知道的宿主信息。`system.init` 之前一个 rpc 都收不到，因为
/// 连状态该往哪写都还不知道。
struct Session {
    data_dir: PathBuf,
    spool_dir: PathBuf,
    host_version: String,
    protocol: u64,
}

fn main() {
    let stdout = Arc::new(Mutex::new(io::stdout()));
    let stdin = io::stdin();
    let mut session: Option<Session> = None;
    // 导出根目录只算一次：它取决于安装包的位置，运行期不会变。
    let mut exporter: Option<Exporter> = None;

    for line in stdin.lock().lines().map_while(Result::ok) {
        if line.trim().is_empty() {
            continue;
        }
        let Ok(req) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        let id = req.get("id").cloned();
        let method = req
            .get("method")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();

        match method.as_str() {
            "system.init" => {
                let params = req.get("params").cloned().unwrap_or(Value::Null);
                let data_dir = params
                    .get("data_dir")
                    .and_then(Value::as_str)
                    .map(PathBuf::from)
                    .unwrap_or_else(|| PathBuf::from("."));
                let spool_dir = params
                    .get("spool_dir")
                    .and_then(Value::as_str)
                    .map(PathBuf::from)
                    .unwrap_or_else(|| data_dir.join("spool"));
                let host_version = params
                    .get("host_version")
                    .and_then(Value::as_str)
                    .unwrap_or("unknown")
                    .to_string();
                let protocol = params
                    .get("protocol_version")
                    .and_then(Value::as_u64)
                    .unwrap_or(1);
                session = Some(Session {
                    data_dir,
                    spool_dir,
                    host_version,
                    protocol,
                });
                exporter = Exporter::from_runtime().ok();
                if let Some(id) = id {
                    write_frame(
                        &stdout,
                        json!({
                            "jsonrpc": "2.0", "id": id,
                            "result": {
                                "ok": true,
                                "supported_protocol": 1,
                                // 这个后端真实现了什么。宿主拿它和自己的集合求交，
                                // 少声明一项就在那一侧关掉一项。SSE 是宿主侧的通道，
                                // 不是插件能力，所以不在这里声明。
                                "capabilities": [
                                    "rpc.invoke",
                                    "event.emit",
                                    "host.action",
                                    "file.ref"
                                ]
                            }
                        }),
                    );
                }
            }
            "rpc.invoke" => {
                let Some(active) = session.as_ref() else {
                    if let Some(id) = id {
                        write_frame(
                            &stdout,
                            json!({"jsonrpc":"2.0","id":id,
                                   "error":{"code":-32603,"message":"system.init 还没握手"}}),
                        );
                    }
                    continue;
                };
                let params = req.get("params").cloned().unwrap_or(Value::Null);
                let cmd = params
                    .get("cmd")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                // 页面提交的资产正文可能超过宿主的内联上限，届时装成文件引用；
                // 先认领掉，命令层看到的就都是普通 JSON。
                let raw_args = params.get("args").cloned().unwrap_or(json!({}));
                let spilled = has_ref(&raw_args);
                let args = match resolve_refs(&active.spool_dir, raw_args) {
                    Ok(args) => args,
                    Err(message) => {
                        if let Some(id) = id {
                            write_frame(
                                &stdout,
                                json!({"jsonrpc":"2.0","id":id,
                                       "error":{"code":-32602,"message":message}}),
                            );
                        }
                        continue;
                    }
                };

                let outcome = handle(
                    &cmd,
                    &args,
                    active,
                    &mut exporter,
                    spilled,
                );
                match outcome {
                    Ok((result, changed)) => {
                        if let Some(id) = id {
                            write_frame(
                                &stdout,
                                json!({"jsonrpc":"2.0","id":id,"result":result}),
                            );
                        }
                        // 改过东西就推一条：页面靠它把计数刷成新值，而不是靠
                        // 用户再点一次"重新扫描"。
                        if let Some(view) = changed {
                            write_frame(
                                &stdout,
                                json!({"jsonrpc":"2.0","method":"event.emit","params":{
                                    "topic": TOPIC,
                                    "payload": { "view": view, "cmd": cmd }
                                }}),
                            );
                        }
                    }
                    Err((code, message)) => {
                        if let Some(id) = id {
                            write_frame(
                                &stdout,
                                json!({"jsonrpc":"2.0","id":id,
                                       "error":{"code":code,"message":message}}),
                            );
                        }
                    }
                }
            }
            "system.shutdown" => {
                if let Some(id) = id {
                    write_frame(
                        &stdout,
                        json!({"jsonrpc":"2.0","id":id,"result":{"ok":true}}),
                    );
                }
                break;
            }
            _ => {}
        }
    }
    // stdin EOF：不做任何后台线程的收尾，因为本来就没有后台线程。
}

/// 返回 `(结果, 被改动的视图)`；视图为 `None` 表示纯读，不推事件。
fn handle(
    cmd: &str,
    args: &Value,
    session: &Session,
    exporter: &mut Option<Exporter>,
    spilled: bool,
) -> Result<(Value, Option<&'static str>), (i64, String)> {
    let text_arg = |key: &str| {
        args.get(key)
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string()
    };
    let require_asset_id = || match text_arg("assetId") {
        id if id.is_empty() => Err((store::INVALID_PARAMS, "缺 assetId".to_string())),
        id => Ok(id),
    };

    match cmd {
        "system.state" => {
            let mut state = json!({
                "ok": true,
                "pluginVersion": PLUGIN_VERSION,
                "protocol": session.protocol,
                "hostVersion": session.host_version,
                "dataDir": session.data_dir,
                "spoolDir": session.spool_dir,
                "exportsDir": exporter.as_ref().map(|e| e.root().to_path_buf()).unwrap_or_default(),
                "topic": TOPIC
            });
            // 有人显式设了 EB_EXPORT_DIR 却被按安装包内的规则改掉，得让他看见，
            // 否则页脚那个目录像个 bug。
            if let Some(note) = exporter.as_ref().and_then(|e| e.env_note()) {
                state["exportDirNote"] = json!(note);
            }
            Ok((state, None))
        }
        "system.reset" => {
            let fresh = Store::reset(&session.data_dir)?;
            fresh.save(&session.data_dir)?;
            Ok((json!({ "ok": true, "assets": fresh.assets.len() }), Some("assets")))
        }
        "assets.list" => {
            let store = Store::open(&session.data_dir)?;
            Ok((with_recovery(store.list_assets(), &store), None))
        }
        "assets.remote" => {
            let store = Store::open(&session.data_dir)?;
            Ok((with_recovery(store.list_remote(), &store), None))
        }
        "assets.save" => {
            let asset_id = require_asset_id()?;
            let payload = text_arg("payloadText");
            let mut store = Store::open(&session.data_dir)?;
            let asset = store.save_payload(&asset_id, &payload)?;
            store.save(&session.data_dir)?;
            Ok((asset, Some("assets")))
        }
        "assets.publish" => {
            let asset_id = require_asset_id()?;
            let changelog = text_arg("changelog");
            let force = args
                .get("forceMerge")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let mut store = Store::open(&session.data_dir)?;
            let result = store.publish(&asset_id, &changelog, force)?;
            // 体检未通过时后端一个字节都没改，再推一条 changed 只会让页面白拉一次。
            if result.get("status").and_then(Value::as_str) == Some("sanitization_blocked") {
                return Ok((result, None));
            }
            store.save(&session.data_dir)?;
            Ok((result, Some("assets")))
        }
        "assets.pull" => {
            let asset_id = require_asset_id()?;
            let mut store = Store::open(&session.data_dir)?;
            let result = store.pull(&asset_id)?;
            store.save(&session.data_dir)?;
            Ok((result, Some("assets")))
        }
        "assets.export" => {
            let asset_id = require_asset_id()?;
            let store = Store::open(&session.data_dir)?;
            let files = export::gerrit_files(&store, &asset_id)?;
            let Some(active) = exporter.as_ref() else {
                return Err((
                    store::INTERNAL_ERROR,
                    "找不到导出目录：安装包里没有 web-dist，或 EB_EXPORT_DIR 被按规则忽略（见插件日志）"
                        .to_string(),
                ));
            };
            let mut result = active.write(&asset_id, &files)?;
            // 顺手把"参数是否走了文件引用"报回去，让挂载腿能看见 file.ref 这条路径。
            result["argsSpilled"] = json!(spilled);
            Ok((result, None))
        }
        "ledger.list" => {
            let store = Store::open(&session.data_dir)?;
            Ok((with_recovery(store.list_uncleaned(), &store), None))
        }
        "ledger.preview" => {
            let run_id = text_arg("runId");
            if run_id.is_empty() {
                return Err((store::INVALID_PARAMS, "缺 runId".to_string()));
            }
            Ok((
                Store::open(&session.data_dir)?.preview_cleanup(&run_id)?,
                None,
            ))
        }
        "ledger.cleanup" => {
            let run_id = text_arg("runId");
            if run_id.is_empty() {
                return Err((store::INVALID_PARAMS, "缺 runId".to_string()));
            }
            let confirmed = args
                .get("confirmed")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let mut store = Store::open(&session.data_dir)?;
            let result = store.execute_cleanup(&run_id, confirmed)?;
            store.save(&session.data_dir)?;
            Ok((result, Some("ledger")))
        }
        other => Err((
            -32601,
            format!("unknown cmd: {other}（可用：system.state/assets.list/assets.remote/assets.save/assets.publish/assets.pull/assets.export/ledger.list/ledger.preview/ledger.cleanup/system.reset）"),
        )),
    }
}

/// 状态回退说明挂在**只读视图**的应答里带给页面；写操作的应答不放，免得盖掉用户
/// 刚点出来的结果。只有真发生回退的那次 `open` 带得上——随后落盘的就是好种子。
fn with_recovery(mut payload: Value, store: &Store) -> Value {
    if let Some(notice) = &store.recovery {
        payload["recovery"] = notice.clone();
    }
    payload
}

/// 只看形状，不数深度：能递归多深由解析器定（见 `the_parser_is_the_depth_bound`）。
fn has_ref(value: &Value) -> bool {
    match value {
        Value::Object(members) => members.contains_key(REF_KEY) || members.values().any(has_ref),
        Value::Array(items) => items.iter().any(has_ref),
        _ => false,
    }
}

/// 认领所有 `{"$eb_file": {...}}`：路径必须落在宿主给的 spool 里、字节数必须等于
/// 声明值，读一次就删——和示例后端同一条规矩。spool 里那份正文也是 `from_str`
/// 出来的，所以两条递归都被解析器的 128 层上限兜住。
fn resolve_refs(spool: &Path, value: Value) -> Result<Value, String> {
    match value {
        Value::Object(members) => {
            if members.contains_key(REF_KEY) {
                return read_ref(spool, &members);
            }
            let mut resolved = Map::new();
            for (key, member) in members {
                resolved.insert(key, resolve_refs(spool, member)?);
            }
            Ok(Value::Object(resolved))
        }
        Value::Array(items) => items
            .into_iter()
            .map(|item| resolve_refs(spool, item))
            .collect::<Result<Vec<_>, _>>()
            .map(Value::Array),
        other => Ok(other),
    }
}

fn read_ref(spool: &Path, members: &Map<String, Value>) -> Result<Value, String> {
    let body = members
        .get(REF_KEY)
        .and_then(Value::as_object)
        .ok_or("malformed $eb_file reference")?;
    let path = body
        .get("path")
        .and_then(Value::as_str)
        .ok_or("malformed $eb_file reference: no path")?;
    let bytes = body
        .get("bytes")
        .and_then(Value::as_u64)
        .ok_or("malformed $eb_file reference: no bytes")?;
    let root = spool
        .canonicalize()
        .map_err(|e| format!("spool dir is unusable: {e}"))?;
    let full = Path::new(path)
        .canonicalize()
        .map_err(|e| format!("cannot resolve {path}: {e}"))?;
    if !full.starts_with(&root) {
        return Err(format!("{path} is outside the spool dir"));
    }
    let meta = fs::metadata(&full).map_err(|e| format!("cannot stat {path}: {e}"))?;
    if !meta.is_file() || meta.len() != bytes {
        return Err(format!("{path} is not the declared {bytes} bytes"));
    }
    let text = fs::read_to_string(&full).map_err(|e| format!("cannot read {path}: {e}"))?;
    let value: Value = serde_json::from_str(&text).map_err(|e| format!("{path} is not JSON: {e}"))?;
    fs::remove_file(&full).map_err(|e| format!("cannot remove {path}: {e}"))?;
    Ok(value)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// `has_ref` 与 `resolve_refs` 都靠递归走参数树，深度上限来自 `serde_json`
    /// 而不是这两处代码。这条测试钉住那个前提：超限的文档在解析阶段就进不来，
    /// 所以递归侧不需要再造一个深度计数器。
    #[test]
    fn the_parser_is_the_depth_bound() {
        let deep = format!("{}{}", "[".repeat(200), "]".repeat(200));
        assert!(
            serde_json::from_str::<Value>(&deep).is_err(),
            "the walker's bound lives in the parser"
        );
        let fits = format!("{}{}", "[".repeat(100), "]".repeat(100));
        let value = serde_json::from_str::<Value>(&fits).unwrap();
        assert!(!has_ref(&value));
        // 没有引用时 `resolve_refs` 是恒等映射，100 层也只是递归，不炸栈。
        let resolved = resolve_refs(Path::new("/nonexistent-spool"), value).unwrap();
        assert_eq!(resolved, serde_json::from_str::<Value>(&fits).unwrap());
    }
}

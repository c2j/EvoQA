// 端到端跑的是真实进程：起后端、握手、按 `rpc.invoke` 发命令、数 stdout 上的
// JSON-RPC 帧。协议值（topic、错误码）在这里写死而不是引用内部常量——断言的
// 应该是线上的字节。
use serde_json::{json, Value};
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Mutex, OnceLock};

const TOPIC: &str = "evoqa.changed";
const REJECTED: i64 = -32001;
const BIN: &str = env!("CARGO_BIN_EXE_evobuddy-evoqa-assets");

/// 有会改 `EB_EXPORT_DIR` 的用例，串行跑以免互相干扰。
fn gate() -> &'static Mutex<()> {
    static GATE: OnceLock<Mutex<()>> = OnceLock::new();
    GATE.get_or_init(|| Mutex::new(()))
}

fn workdir(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("evoqa-plugin-rpc-{}-{tag}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(dir.join("web-dist")).unwrap();
    dir
}

/// 起后端、握手、按顺序发 rpc.invoke，返回 `(按 id 配对的应答, 期间收到的通知)`。
fn rpc_session(dir: &Path, frames: &[Value]) -> (Vec<Value>, Vec<Value>) {
    let _guard = gate().lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    std::env::set_var("EB_EXPORT_DIR", dir.join("web-dist/exports"));
    assert!(Path::new(BIN).is_file(), "{BIN} was not built with the tests");
    let mut child = Command::new(BIN)
        .arg("--stdio")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("spawn the plugin backend");
    let mut stdin = child.stdin.take().unwrap();
    let mut stdout = BufReader::new(child.stdout.take().unwrap());
    let mut answers = Vec::new();
    let mut notes = Vec::new();

    let mut read_until = |wanted: i64, answers: &mut Vec<Value>, notes: &mut Vec<Value>| {
        loop {
            let mut line = String::new();
            let read = stdout
                .read_line(&mut line)
                .unwrap_or_else(|e| panic!("reading id {wanted}: {e}"));
            assert!(read > 0, "no answer for id {wanted}");
            let frame: Value = serde_json::from_str(line.trim())
                .unwrap_or_else(|e| panic!("bad frame for {wanted}: {line}{e}"));
            if frame.get("id").and_then(Value::as_i64) == Some(wanted) {
                answers.push(frame);
                return;
            }
            notes.push(frame);
        }
    };

    let init = json!({
        "jsonrpc": "2.0", "id": 1, "method": "system.init",
        "params": {
            "protocol_version": 1, "host_version": "0.7.39-test",
            "data_dir": dir.join("data"), "spool_dir": dir.join("data/spool"),
            "inline_limit": 1024 * 1024,
            "capabilities": ["rpc.invoke", "event.emit", "host.action", "file.ref"]
        }
    });
    writeln!(stdin, "{init}").unwrap();
    stdin.flush().unwrap();
    read_until(1, &mut answers, &mut notes);

    for (index, frame) in frames.iter().enumerate() {
        let id = index as i64 + 2;
        let mut body = frame.clone();
        body["id"] = json!(id);
        writeln!(stdin, "{body}").unwrap();
        stdin.flush().unwrap();
        read_until(id, &mut answers, &mut notes);
    }

    writeln!(
        stdin,
        "{{\"jsonrpc\":\"2.0\",\"id\":900,\"method\":\"system.shutdown\"}}"
    )
    .unwrap();
    stdin.flush().unwrap();
    drop(stdin);
    let status = child.wait().expect("wait the backend");
    assert!(status.success(), "backend exited with {status}");
    (answers, notes)
}

fn invoke(cmd: &str, args: Value) -> Value {
    json!({"jsonrpc":"2.0","method":"rpc.invoke","params":{"cmd":cmd,"args":args}})
}

#[test]
fn handshake_reports_the_negotiated_protocol_and_capabilities() {
    let dir = workdir("handshake");
    let (answers, notes) = rpc_session(&dir, &[invoke("system.state", json!({}))]);
    let init = &answers[0]["result"];
    assert_eq!(init["ok"], json!(true));
    assert_eq!(init["supported_protocol"], json!(1));
    assert_eq!(
        init["capabilities"],
        json!(["rpc.invoke", "event.emit", "host.action", "file.ref"])
    );
    let state = &answers[1]["result"];
    assert_eq!(state["hostVersion"], json!("0.7.39-test"));
    assert_eq!(state["protocol"], json!(1));
    assert_eq!(state["dataDir"], json!(dir.join("data")));
    assert_eq!(state["topic"], json!(TOPIC));
    assert!(notes.is_empty(), "no events before a mutation: {notes:?}");
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn mutations_persist_across_processes_and_emit_one_event_each() {
    let dir = workdir("flow");
    let (answers, notes) = rpc_session(
        &dir,
        &[
            invoke(
                "assets.save",
                json!({"assetId":"fixture.order.vip_expired_user","payloadText":"kind: fixture\nv: 2\n"}),
            ),
            invoke(
                "assets.publish",
                json!({"assetId":"oracle.risk.timeout_rule","changelog":"补充判读口径"}),
            ),
            invoke("ledger.preview", json!({"runId":"QA20261210_0815_9F2A"})),
            invoke("ledger.cleanup", json!({"runId":"QA20261210_0815_9F2A","confirmed":false})),
            invoke("ledger.cleanup", json!({"runId":"QA20261210_0815_9F2A","confirmed":true})),
            invoke("ledger.list", json!({})),
        ],
    );
    assert_eq!(answers[1]["result"]["syncState"], json!("modified"));
    assert_eq!(answers[2]["result"]["status"], json!("published"));
    assert_eq!(answers[2]["result"]["publishedVersion"], json!(1));
    assert_eq!(answers[3]["result"]["requiresConfirmation"], json!(true));
    // 未确认的超阈值清理是一条 JSON-RPC 错误，不是"成功但没做事"。
    assert_eq!(answers[4]["error"]["code"], json!(REJECTED));
    assert!(answers[4]["result"].is_null());
    assert_eq!(answers[5]["result"]["cleanedCount"], json!(3));
    assert_eq!(answers[6]["result"]["runs"].as_array().unwrap().len(), 0);

    let methods: Vec<&str> = notes
        .iter()
        .map(|note| note["method"].as_str().unwrap_or_default())
        .collect();
    assert_eq!(methods, vec!["event.emit"; 3], "只有写操作推事件: {notes:?}");
    let views: Vec<&str> = notes
        .iter()
        .map(|note| note["params"]["payload"]["view"].as_str().unwrap_or_default())
        .collect();
    assert_eq!(views, vec!["assets", "assets", "ledger"]);

    // 第二条管道：新进程从同一个 data_dir 起来，看到的是清理后的状态。
    let (again, _) = rpc_session(&dir, &[invoke("assets.list", json!({}))]);
    let assets = again[1]["result"]["assets"].as_array().unwrap();
    let oracle = assets
        .iter()
        .find(|a| a["assetId"] == json!("oracle.risk.timeout_rule"))
        .unwrap();
    assert_eq!(oracle["syncState"], json!("synced"));
    assert_eq!(oracle["version"], json!(1));
    assert!(fs::File::open(dir.join("data/state.json")).is_ok());
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn export_lands_inside_web_dir_and_is_readable_by_url() {
    let dir = workdir("export");
    let (answers, _) = rpc_session(
        &dir,
        &[invoke("assets.export", json!({"assetId":"scenario.order.vip_expired"}))],
    );
    let result = &answers[1]["result"];
    assert_eq!(result["argsSpilled"], json!(false));
    let files = result["files"].as_array().unwrap();
    assert_eq!(files.len(), 3, "场景 + flow + fixture 依赖");
    let downloads = result["downloads"].as_array().unwrap();
    assert_eq!(downloads.len(), 4, "含 manifest.json");
    for entry in downloads {
        let url = entry["url"].as_str().unwrap();
        assert!(url.starts_with("exports/export-"), "{url}");
        assert!(!url.starts_with('/') && !url.contains(".."), "{url}");
        // 宿主就是把这段尾巴拼在 canonical 的 web_dir 下面，这里等价复现。
        let on_disk = dir.join("web-dist").join(url);
        assert!(on_disk.is_file(), "{} was never written", on_disk.display());
    }
    let manifest: Value = serde_json::from_str(
        &fs::read_to_string(
            dir.join("web-dist")
                .join(result["dir"].as_str().unwrap())
                .join("manifest.json"),
        )
        .unwrap(),
    )
    .unwrap();
    assert_eq!(manifest["assetId"], json!("scenario.order.vip_expired"));
    // manifest 自己列的是写出去的数据文件，不含它本身。
    assert_eq!(manifest["files"].as_array().unwrap().len(), 3);
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn a_blocked_publish_answers_without_pushing_an_event() {
    let dir = workdir("blocked");
    let dirty = "kind: fixture\npassword: \"hunter2\"\nendpoint: http://10.4.1.9/callback\n";
    let (answers, notes) = rpc_session(
        &dir,
        &[
            invoke(
                "assets.save",
                json!({"assetId":"fixture.order.vip_expired_user","payloadText":dirty}),
            ),
            invoke(
                "assets.publish",
                json!({"assetId":"fixture.order.vip_expired_user","changelog":"带着明文密码提交"}),
            ),
            invoke("assets.list", json!({})),
        ],
    );
    let blocked = &answers[2]["result"];
    assert_eq!(blocked["status"], json!("sanitization_blocked"));
    assert_eq!(blocked["sanitizationIssues"].as_array().unwrap().len(), 2);
    // 体检没过的发布一个字节都没改，所以只有 save 那一条通知。
    assert_eq!(notes.len(), 1, "被拦的发布不该推事件: {notes:?}");
    assert_eq!(notes[0]["params"]["payload"]["cmd"], json!("assets.save"));
    let assets = answers[3]["result"]["assets"].as_array().unwrap();
    let fixture = assets
        .iter()
        .find(|a| a["assetId"] == json!("fixture.order.vip_expired_user"))
        .unwrap();
    assert_eq!(fixture["syncState"], json!("modified"));
    assert_eq!(fixture["version"], json!(2));
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn a_corrupt_state_file_comes_back_as_the_seed_plus_a_visible_notice() {
    let dir = workdir("recover");
    fs::create_dir_all(dir.join("data")).unwrap();
    fs::write(dir.join("data/state.json"), "not json at all {").unwrap();

    let (answers, notes) = rpc_session(
        &dir,
        &[
            invoke("assets.list", json!({})),
            invoke("ledger.list", json!({})),
        ],
    );
    let assets = &answers[1]["result"];
    assert_eq!(
        assets["assets"].as_array().unwrap().len(),
        4,
        "回退到种子，这条 rpc 照样成功"
    );
    assert_eq!(assets["recovery"]["saved"], json!(true), "页面得知道发生了回退");
    assert!(assets["recovery"]["reason"]
        .as_str()
        .unwrap()
        .contains("不是合法 JSON"));
    // 第二次读的是刚落盘的好种子，不再重复提醒。
    assert!(answers[2]["result"]["recovery"].is_null(), "回退只说一次");
    assert!(dir.join("data/state.corrupt.json").is_file());
    assert!(notes.is_empty(), "纯读不推事件: {notes:?}");
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn an_unknown_command_is_a_method_not_found_error() {
    let dir = workdir("unknown");
    let (answers, notes) = rpc_session(&dir, &[invoke("assets.dropEverything", json!({}))]);
    assert_eq!(answers[1]["error"]["code"], json!(-32601));
    assert!(answers[1]["error"]["message"]
        .as_str()
        .unwrap()
        .contains("assets.export"));
    assert!(notes.is_empty());
    let _ = fs::remove_dir_all(&dir);
}

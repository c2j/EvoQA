//! 导出通道：后端把 Gerrit 平铺文件写进**自己声明过的 `web_dir`**，页面再用相对链接取。
//!
//! 这是 Step 2.4 选定的过渡约定，不是宿主提供的能力——宿主的静态服务只认
//! `workbench.web_dir`（`plugin_web_server.rs` 的 `static_response`），没有
//! `data_dir` 的下载路由，`file.ref` 的 spool 也只对宿主可见、页面对它一无所知。
//! 写进 `web_dir` 换来了"不改宿主就能真下载"，代价是导出物落进了一个
//! **任何持有本插件 token 的页面都能整目录读**的位置，而且升级会被覆盖。
//! 这两条都记在 `docs/plugin-protocol.md` §4，不当作已通过。

use crate::store::{RpcError, Store, INTERNAL_ERROR, NOT_FOUND};
use serde_json::{json, Value};
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

/// 一个安装包内最多留多少份导出，超出的按目录名顺序删最旧。
pub const KEEP_EXPORT_DIRS: usize = 20;

pub struct Exporter {
    /// `<web_dir>/exports` 的绝对路径。
    root: PathBuf,
}

impl Exporter {
    /// 显式根目录，测试与 `EB_EXPORT_DIR` 都走这里。
    pub fn at(root: PathBuf) -> Self {
        Self { root }
    }

    /// 优先 `EB_EXPORT_DIR`（开发态的 vite dev-bridge 用它把导出留在源码树里），
    /// 否则从可执行文件位置反推安装包根：`<plugin>/bin/<binary>` → `<plugin>/web-dist/exports`。
    /// 反推失败就说清楚原因，绝不退回到"当前工作目录"这种跟着宿主走的位置。
    pub fn from_runtime() -> Result<Self, RpcError> {
        if let Some(dir) = std::env::var_os("EB_EXPORT_DIR") {
            return Ok(Self::at(PathBuf::from(dir)));
        }
        let exe = std::env::current_exe()
            .map_err(|e| (INTERNAL_ERROR, format!("拿不到自身路径: {e}")))?
            .canonicalize()
            .map_err(|e| (INTERNAL_ERROR, format!("解析自身路径失败: {e}")))?;
        let plugin_root = exe
            .parent()
            .and_then(Path::parent)
            .ok_or((INTERNAL_ERROR, "可执行文件不在 bin/ 下一层".to_string()))?;
        let web_dir = plugin_root.join("web-dist");
        if !web_dir.is_dir() {
            return Err((
                INTERNAL_ERROR,
                format!("{} 不是目录：请先跑 plugin/build.sh 生成 web-dist", web_dir.display()),
            ));
        }
        Ok(Self::at(web_dir.join("exports")))
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    /// 写一份导出，返回页面可直接使用的相对 URL（相对 `entry_html` 所在目录）。
    pub fn write(&self, asset_id: &str, files: &[(String, String)]) -> Result<Value, RpcError> {
        let stamp = format!("export-{}-{}", unix_seconds(), slug(asset_id));
        let dir = self.root.join(&stamp);
        fs::create_dir_all(&dir)
            .map_err(|e| (INTERNAL_ERROR, format!("无法创建 {}: {e}", dir.display())))?;

        let mut downloads = Vec::new();
        let mut previews = Vec::new();
        for (path, content) in files {
            let rel = safe_relpath(path)?;
            let target = dir.join(&rel);
            if let Some(parent) = target.parent() {
                fs::create_dir_all(parent).map_err(|e| {
                    (INTERNAL_ERROR, format!("无法创建 {}: {e}", parent.display()))
                })?;
            }
            if target.symlink_metadata().is_ok_and(|meta| meta.file_type().is_symlink()) {
                return Err((
                    INTERNAL_ERROR,
                    format!("{} 是个符号链接，拒绝覆盖", target.display()),
                ));
            }
            fs::write(&target, content.as_bytes())
                .map_err(|e| (INTERNAL_ERROR, format!("无法写 {}: {e}", target.display())))?;
            let url = format!("exports/{stamp}/{rel}");
            downloads.push(json!({ "path": rel, "url": url, "bytes": content.len() }));
            previews.push(json!({ "path": rel, "content": content }));
        }

        let manifest = json!({
            "assetId": asset_id,
            "exportedAt": crate::store::now_stamp(),
            "note": "由 evoqa-assets 插件后端写入 web_dir/exports，任何持该插件 token 的页面都能读",
            "files": downloads,
        });
        fs::write(
            dir.join("manifest.json"),
            serde_json::to_string_pretty(&manifest)
                .map_err(|e| (INTERNAL_ERROR, e.to_string()))?
                .as_bytes(),
        )
        .map_err(|e| (INTERNAL_ERROR, format!("无法写清单: {e}")))?;
        downloads.push(json!({
            "path": "manifest.json",
            "url": format!("exports/{stamp}/manifest.json"),
            "bytes": 0,
        }));

        self.prune()?;
        Ok(json!({
            "stamp": stamp,
            "dir": format!("exports/{stamp}"),
            "files": previews,
            "downloads": downloads,
        }))
    }

    /// 只删自己命名的那批目录，别的什么都不碰。
    fn prune(&self) -> Result<(), RpcError> {
        let Ok(entries) = fs::read_dir(&self.root) else {
            return Ok(());
        };
        let mut dirs: Vec<String> = entries
            .flatten()
            .filter_map(|entry| {
                let name = entry.file_name().to_string_lossy().to_string();
                (name.starts_with("export-") && entry.path().is_dir()).then_some(name)
            })
            .collect();
        if dirs.len() <= KEEP_EXPORT_DIRS {
            return Ok(());
        }
        dirs.sort();
        let excess = dirs.len() - KEEP_EXPORT_DIRS;
        for name in dirs.into_iter().take(excess) {
            let _ = fs::remove_dir_all(self.root.join(name));
        }
        Ok(())
    }
}

/// `exportGerritPreview` 的目录映射：flow 进 flows、fixture 进 fixtures、
/// 判读规则归 wiki，其余算场景；递归打齐一层依赖，和 mock 层同口径。
pub fn gerrit_files(store: &Store, asset_id: &str) -> Result<Vec<(String, String)>, RpcError> {
    let asset = store
        .assets
        .iter()
        .find(|a| a.get("assetId").and_then(Value::as_str) == Some(asset_id))
        .ok_or((NOT_FOUND, format!("未找到 {asset_id}")))?;
    let mut files = vec![(
        format!(
            "{}/{}.{}",
            kind_dir(&asset_kind(asset)),
            asset_id,
            asset_format(asset)
        ),
        text(asset, "payloadText"),
    )];
    for dep in asset["dependencies"].as_array().cloned().unwrap_or_default() {
        let dep_id = text(&dep, "assetId");
        if let Some(child) = store
            .assets
            .iter()
            .find(|a| a.get("assetId").and_then(Value::as_str) == Some(dep_id.as_str()))
        {
            let dir = if asset_kind(child) == "flow" { "flows" } else { "fixtures" };
            files.push((
                format!("{dir}/{dep_id}.{}", asset_format(child)),
                text(child, "payloadText"),
            ));
        }
    }
    Ok(files)
}

fn asset_kind(asset: &Value) -> String {
    text(asset, "kind")
}

fn asset_format(asset: &Value) -> String {
    let format = text(asset, "format");
    if format.is_empty() {
        "txt".to_string()
    } else {
        slug(&format)
    }
}

fn kind_dir(kind: &str) -> &'static str {
    match kind {
        "flow" => "flows",
        "fixture" => "fixtures",
        "oracle_rule" => "wiki",
        _ => "scenarios",
    }
}

fn text(value: &Value, key: &str) -> String {
    value
        .get(key)
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string()
}

fn unix_seconds() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_secs())
        .unwrap_or_default()
}

/// 目录名用：只留 `[A-Za-z0-9._-]`，其余换成 `-`，空则退回 `item`。
fn slug(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-') {
                c
            } else {
                '-'
            }
        })
        .collect();
    let trimmed = cleaned.trim_matches(|c| c == '.' || c == '-').to_string();
    if trimmed.is_empty() {
        "item".to_string()
    } else {
        trimmed.chars().take(80).collect()
    }
}

/// 校验导出内相对路径，并返回规范化后的字符串。任何绝对路径、`..`、反斜杠、
/// 隐藏文件、非 `[A-Za-z0-9._-]` 的段都直接拒——这些名字最终会变成一个 URL，
/// 也会被拼进真实文件系统。
fn safe_relpath(raw: &str) -> Result<String, RpcError> {
    let bad = |why: &str| (INTERNAL_ERROR, format!("不安全的导出路径 {raw:?}: {why}"));
    if raw.is_empty() || raw.len() > 200 || raw.contains('\\') || raw.starts_with('/') {
        return Err(bad("空、过长、含反斜杠或以 / 开头"));
    }
    let mut parts = Vec::new();
    for component in Path::new(raw).components() {
        match component {
            Component::Normal(segment) => {
                let name = segment.to_string_lossy().to_string();
                if name.starts_with('.')
                    || !name
                        .chars()
                        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
                {
                    return Err(bad("段名含非法字符或以点开头"));
                }
                parts.push(name);
            }
            Component::ParentDir | Component::CurDir => return Err(bad("含 . 或 ..")),
            _ => return Err(bad("含非常规组件")),
        }
    }
    if parts.is_empty() || parts.len() > 4 {
        return Err(bad("段数不在 1..=4"));
    }
    Ok(parts.join("/"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn dir(tag: &str) -> PathBuf {
        let path = std::env::temp_dir().join(format!("evoqa-export-{}-{tag}", std::process::id()));
        let _ = fs::remove_dir_all(&path);
        path
    }

    #[test]
    fn export_maps_directories_and_includes_dependencies() {
        let store = Store::from_value(&json!({
            "assets": [
                {
                    "assetId": "scenario.order.vip_expired",
                    "kind": "scenario",
                    "format": "yaml",
                    "payloadText": "kind: scenario\n",
                    "dependencies": [
                        { "assetId": "flow.legacy.order_submit", "kind": "flow" },
                        { "assetId": "fixture.order.vip_expired_user", "kind": "fixture" },
                        { "assetId": "oracle.risk.timeout_rule", "kind": "oracle_rule" }
                    ]
                },
                { "assetId": "flow.legacy.order_submit", "kind": "flow", "format": "ts", "payloadText": "export default 1;\n" },
                { "assetId": "fixture.order.vip_expired_user", "kind": "fixture", "format": "yaml", "payloadText": "kind: fixture\n" }
            ],
            "remoteCatalog": [],
            "runs": [],
        }))
        .unwrap();
        let files = gerrit_files(&store, "scenario.order.vip_expired").unwrap();
        // 依赖里那条 oracle_rule 本地没有正文，按 mock 层的 `if (child)` 跳过。
        assert_eq!(files.len(), 3);
        assert_eq!(
            files[0].0,
            "scenarios/scenario.order.vip_expired.yaml"
        );
        assert_eq!(files[1].0, "flows/flow.legacy.order_submit.ts");
        assert_eq!(files[2].0, "fixtures/fixture.order.vip_expired_user.yaml");
        assert_eq!(files[1].1, "export default 1;\n");
        assert_eq!(
            gerrit_files(&store, "nope.nope").unwrap_err().0,
            NOT_FOUND
        );
    }

    #[test]
    fn export_writes_files_and_returns_relative_urls() {
        let root = dir("write");
        let exporter = Exporter::at(root.clone());
        let out = exporter
            .write(
                "scenario.order.vip_expired",
                &[
                    ("scenarios/a.yaml".to_string(), "kind: scenario\n".to_string()),
                    ("flows/b.ts".to_string(), "export default 1;\n".to_string()),
                ],
            )
            .unwrap();
        let stamp = out["stamp"].as_str().unwrap().to_string();
        assert!(stamp.starts_with("export-"));
        assert_eq!(out["downloads"].as_array().unwrap().len(), 3); // 两个文件 + manifest
        assert_eq!(
            out["downloads"][0]["url"],
            json!(format!("exports/{stamp}/scenarios/a.yaml"))
        );
        assert_eq!(
            fs::read_to_string(root.join(&stamp).join("scenarios/a.yaml")).unwrap(),
            "kind: scenario\n"
        );
        assert_eq!(
            fs::read_to_string(root.join(&stamp).join("flows/b.ts")).unwrap(),
            "export default 1;\n"
        );
        let manifest: Value =
            serde_json::from_str(&fs::read_to_string(root.join(&stamp).join("manifest.json")).unwrap())
                .unwrap();
        assert_eq!(manifest["assetId"], json!("scenario.order.vip_expired"));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn unsafe_paths_are_refused() {
        for raw in [
            "../escape.yaml",
            "a/../../b.yaml",
            "/abs.yaml",
            "win\\path.yaml",
            ".hidden.yaml",
            "",
            "deep/a/b/c/d.yaml",
            "bad name.yaml",
        ] {
            assert!(
                safe_relpath(raw).is_err(),
                "{raw:?} must not be accepted as an export path"
            );
        }
        assert_eq!(safe_relpath("scenarios/x.yaml").unwrap(), "scenarios/x.yaml");
    }

    #[test]
    fn a_hostile_asset_id_cannot_escape_through_the_stamp() {
        let root = dir("slug");
        let exporter = Exporter::at(root.clone());
        // 目录名靠 slug 兜住：`..` 与 `/` 都会被换成 `-`。
        let out = exporter
            .write("../../etc/passwd", &[("x.txt".to_string(), "x".to_string())])
            .unwrap();
        let stamp = out["stamp"].as_str().unwrap().to_string();
        assert!(!stamp.contains(".."), "{stamp}");
        assert!(!stamp.contains('/'), "{stamp}");
        assert!(root.join(&stamp).join("x.txt").is_file());
        assert!(!root.join("etc").exists());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn old_exports_are_pruned() {
        let root = dir("prune");
        fs::create_dir_all(&root).unwrap();
        // 时间戳递增，直接造出可排序的旧目录名。
        for i in 0..KEEP_EXPORT_DIRS + 3 {
            fs::create_dir_all(root.join(format!("export-20261214{i:02}"))).unwrap();
            fs::write(
                root.join(format!("export-20261214{i:02}")).join("x.yaml"),
                "x",
            )
            .unwrap();
        }
        let exporter = Exporter::at(root.clone());
        exporter.write("a", &[("x.yaml".to_string(), "y".to_string())]).unwrap();
        let left = fs::read_dir(&root)
            .unwrap()
            .flatten()
            .filter(|e| e.file_name().to_string_lossy().starts_with("export-"))
            .count();
        assert_eq!(left, KEEP_EXPORT_DIRS, "新的一份进来，最旧的一份出去");
        assert!(!root.join("export-2026121400").exists());
        let _ = fs::remove_dir_all(&root);
    }
}

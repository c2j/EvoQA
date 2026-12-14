import { Close } from './icons';
import type { ExportResult } from './types';

// EvoQA 原来的"导出预览"只会渲染 <pre>，没有任何文件真的落盘。
// 插件这一侧后端会把同一批文件写进它自己声明的 web_dir/exports，
// 于是这里能给出可点的相对链接——代价见 plugin/README.md 与
// docs/plugin-protocol.md §4。
interface ExportDialogProps {
  assetId: string;
  result: ExportResult;
  onClose: () => void;
}

export function ExportDialog({ assetId, result, onClose }: ExportDialogProps) {
  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/40 flex items-center justify-center p-6"
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-3xl max-h-[85vh] flex flex-col overflow-hidden shadow-lg">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <div className="text-sm font-semibold text-slate-900">
            标准 Git / Gerrit 仓库平铺导出（{assetId}）
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
            aria-label="关闭"
          >
            <Close className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          <div className="text-xs text-slate-600 space-y-1">
            <div>
              导出批次：<span className="font-mono">{result.stamp}</span>
            </div>
            <div>
              写入位置：<span className="font-mono">{result.dir}/</span>（在本插件的 web 根内，随安装包升级被覆盖）
            </div>
            {result.argsSpilled && <div className="text-amber-700">本次参数经由宿主 spool 的文件引用送达</div>}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {result.downloads.map((entry) => (
              <a
                key={entry.url}
                href={`./${entry.url}`}
                download={entry.path.split('/').pop()}
                className="px-3 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                {entry.path}
                {entry.bytes > 0 && <span className="font-mono opacity-80">{entry.bytes} B</span>}
              </a>
            ))}
          </div>

          {result.files.map((file) => (
            <div key={file.path} className="space-y-1">
              <div className="text-xs font-mono font-medium text-blue-700">{file.path}</div>
              <pre className="text-xs font-mono bg-slate-900 text-slate-100 rounded-lg p-3 overflow-x-auto max-h-48">
                {file.content}
              </pre>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

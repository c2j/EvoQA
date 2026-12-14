import type { ReactNode } from 'react';

// 内联 SVG，替代 EvoQA 里的 lucide-react：插件包要能被离线安装，少一个运行时依赖
// 也少一处 chrome-86 兼容面上的未知数。形状照 lucide 的 24x24 / stroke=2 画。
type IconProps = { className?: string };

function Svg({ className, children }: IconProps & { children: ReactNode }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export const Search = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-3.5-3.5" />
  </Svg>
);

export const CloudUpload = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 16V6" />
    <path d="m8 10 4-4 4 4" />
    <path d="M4 16.5A4.5 4.5 0 0 1 7 8a6 6 0 0 1 11 2.5A3.5 3.5 0 0 1 17.5 17" />
  </Svg>
);

export const CloudDownload = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 6v10" />
    <path d="m8 12 4 4 4-4" />
    <path d="M4 16.5A4.5 4.5 0 0 1 7 8a6 6 0 0 1 11 2.5A3.5 3.5 0 0 1 17.5 17" />
  </Svg>
);

export const FolderGit = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 20V6a2 2 0 0 1 2-2h3.5l2 2.5H18a2 2 0 0 1 2 2V11" />
    <circle cx="9" cy="16" r="1.6" />
    <circle cx="17" cy="16" r="1.6" />
    <path d="M10.6 16h4.8" />
  </Svg>
);

export const Trash = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 7h16" />
    <path d="M10 4h4" />
    <path d="M6 7l1 13h10l1-13" />
    <path d="M10 11v6M14 11v6" />
  </Svg>
);

export const AlertTriangle = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 3.5 21 19H3z" />
    <path d="M12 9v5" />
    <path d="M12 17h.01" />
  </Svg>
);

export const Close = (p: IconProps) => (
  <Svg {...p}>
    <path d="m6 6 12 12M18 6 6 18" />
  </Svg>
);

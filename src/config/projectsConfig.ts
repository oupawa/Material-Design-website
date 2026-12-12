export interface ProjectItem {
  id: string;
  name: string;
  tagline: string;
  description: string;
  status: 'Active' | 'Maintained' | 'Experimental' | 'Archived';
  featured?: boolean;
  techStack: string[];
  repoUrl?: string;
  demoUrl?: string;
  icon: string;
  stats?: string;
}

export const projectsConfig: {
  title: string;
  subtitle: string;
  items: ProjectItem[];
} = {
  title: '开源与作品',
  subtitle: '用工程与设计美学打磨的工具、主题与边缘计算实验',
  items: [
    {
      id: 'sonetto-library',
      name: 'Sonetto_Library',
      tagline: 'Google Material Design 3 Expressive 风格个人空间',
      description: '融合 2025 版 Material 3 Expressive 动态色彩、Google Sans Flex 排版、Pagefind 全文搜索、文章端到端静态加密与 Cloudflare 边缘部署。',
      status: 'Active',
      featured: true,
      techStack: ['Astro 5', 'Tailwind CSS 4', 'M3 Expressive 2025', 'Cloudflare'],
      repoUrl: 'https://github.com/oupawa/Material-Design-website',
      demoUrl: '/',
      icon: 'palette',
      stats: 'Lighthouse 100',
    },
    {
      id: 'hct-palette-studio',
      name: 'HCT Tonal Studio',
      tagline: '实时 Material Design 3 色彩令牌生成器与对比度审计工具',
      description: '基于 Google HCT 感知均匀色彩空间，输入任意品牌色即可自动生成完整的 Light/Dark 语义变量，并支持一键导出 CSS / Tailwind / Figma Tokens。',
      status: 'Active',
      featured: true,
      techStack: ['TypeScript', 'HCT Color', 'WCAG AAA', 'Vite'],
      repoUrl: 'https://github.com/oupawa',
      demoUrl: '/posts/material-design-3-guide',
      icon: 'auto_awesome',
      stats: 'Open Source',
    },
    {
      id: 'cf-edge-kit',
      name: 'CF Edge Blog Kit',
      tagline: 'Cloudflare Workers + D1 + R2 轻量无服务器博客套件',
      description: '为静态博客补充边缘评论、阅读计数、图床签发与 RSS 聚合代理，全套运行在 Cloudflare 免费额度内。',
      status: 'Maintained',
      techStack: ['Cloudflare Workers', 'D1', 'R2', 'Hono'],
      repoUrl: 'https://github.com/oupawa',
      demoUrl: '/posts/cloudflare-deployment-guide',
      icon: 'cloud',
      stats: '< 15ms TTFB',
    },
    {
      id: 'md3-poster-canvas',
      name: 'Canvas Poster Engine',
      tagline: '零依赖纯前端文章分享海报渲染引擎',
      description: '利用 HTML5 Canvas 自动读取当前页面的 Material You 动态色盘，生成排版精致、支持高分屏 DPI 导出的文章分享卡片。',
      status: 'Experimental',
      techStack: ['Canvas 2D', 'CSS Variables', 'Zero Deps'],
      repoUrl: 'https://github.com/oupawa',
      icon: 'share',
      stats: 'Built-in',
    },
  ],
};

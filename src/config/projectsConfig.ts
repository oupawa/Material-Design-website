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
  ],
};

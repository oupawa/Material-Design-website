export type CommentProvider = 'giscus' | 'twikoo' | 'waline' | 'artalk' | 'local';

export interface CommentConfig {
  enabled: boolean;
  provider: CommentProvider;
  giscus: {
    repo: string;
    repoId: string;
    category: string;
    categoryId: string;
    mapping: 'pathname' | 'url' | 'title';
    lang: string;
  };
  twikoo: {
    envId: string;
    region?: string;
    lang?: string;
  };
  waline: {
    serverURL: string;
    lang?: string;
  };
  artalk: {
    server: string;
    site: string;
  };
}

export const commentConfig: CommentConfig = {
  enabled: true,
  // 已切换为 Giscus（基于 GitHub Discussions，零服务器费用）
  provider: 'giscus',
  giscus: {
    repo: 'oupawa/Material-Design-website',
    repoId: '', // 在 https://giscus.app/zh-CN 生成后填入 data-repo-id
    category: 'Announcements',
    categoryId: '', // 在 https://giscus.app/zh-CN 生成后填入 data-category-id
    mapping: 'pathname',
    lang: 'zh-CN',
  },
  twikoo: {
    envId: '',
    region: '',
    lang: 'zh-CN',
  },
  waline: {
    serverURL: '',
    lang: 'zh-CN',
  },
  artalk: {
    server: '',
    site: 'Sonetto_Library',
  },
};

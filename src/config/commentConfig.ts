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
  // 切换为 'giscus' / 'twikoo' / 'waline' / 'artalk' 并填入下方凭证即可无缝对接生产评论后端；
  // 默认 'local' 提供开箱即用的 Material Design 3 交互式本地预览评论体验。
  provider: 'local',
  giscus: {
    repo: 'oupawa/Material-Design-website',
    repoId: '',
    category: 'Announcements',
    categoryId: '',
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

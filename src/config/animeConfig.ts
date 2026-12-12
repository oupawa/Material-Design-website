export type AnimeStatus = 'watching' | 'completed' | 'planned' | 'onhold';

export interface AnimeItem {
  id: string;
  title: string;
  originalTitle: string;
  cover: string;
  status: AnimeStatus;
  watchedEpisodes: number;
  totalEpisodes: number;
  rating: number; // out of 5
  year: string;
  genres: string[];
  review: string;
  link?: string;
}

export const animeConfig: {
  bangumiUid?: string;
  items: AnimeItem[];
} = {
  bangumiUid: '', // 填写 Bangumi UID 后可配合定时工作流自动同步进度
  items: [
    {
      id: 'frieren',
      title: '葬送的芙莉莲',
      originalTitle: '葬送のフリーレン',
      cover: '/images/hero-banner.jpg',
      status: 'completed',
      watchedEpisodes: 28,
      totalEpisodes: 28,
      rating: 5.0,
      year: '2023',
      genres: ['奇幻', '治愈', '公路片'],
      review: '在魔王被打倒之后开始的故事。节奏克制而温柔，配乐与光影演出都堪称艺术品。',
      link: 'https://bgm.tv/subject/400602',
    },
    {
      id: 'violet-evergarden',
      title: '紫罗兰永恒花园',
      originalTitle: 'ヴァイオレット・エヴァーガーデン',
      cover: '/images/cover-m3.jpg',
      status: 'completed',
      watchedEpisodes: 13,
      totalEpisodes: 13,
      rating: 4.9,
      year: '2018',
      genres: ['治愈', '成长', '京阿尼'],
      review: '每一帧都是壁纸级别的作画精度，第十集永远让人热泪盈眶。',
      link: 'https://bgm.tv/subject/183878',
    },
    {
      id: 'dungeon-meshi',
      title: '迷宫饭',
      originalTitle: 'ダンジョン飯',
      cover: '/images/cover-edge.jpg',
      status: 'watching',
      watchedEpisodes: 18,
      totalEpisodes: 24,
      rating: 4.8,
      year: '2024',
      genres: ['美食', '奇幻', '冒险'],
      review: '世界观生态严谨得令人惊叹，看似轻松的魔物料理背后藏着精巧主线。',
      link: 'https://bgm.tv/subject/395491',
    },
    {
      id: 'bocchi-the-rock',
      title: '孤独摇滚！',
      originalTitle: 'ぼっち・ざ・ろっく！',
      cover: '/images/gallery-desk.svg',
      status: 'completed',
      watchedEpisodes: 12,
      totalEpisodes: 12,
      rating: 4.9,
      year: '2022',
      genres: ['音乐', '喜剧', '日常'],
      review: '创意爆棚的演出手法与真诚热烈的乐队现场，社恐共鸣拉满。',
      link: 'https://bgm.tv/subject/328609',
    },
    {
      id: 'apothecary-diaries',
      title: '药屋少女的呢喃',
      originalTitle: '薬屋のひとりごと',
      cover: '/images/gallery-landscape.svg',
      status: 'watching',
      watchedEpisodes: 16,
      totalEpisodes: 24,
      rating: 4.7,
      year: '2024',
      genres: ['推理', '古风', '日常'],
      review: '猫猫的推理视角爽快有趣，伏笔回收行云流水。',
      link: 'https://bgm.tv/subject/419655',
    },
    {
      id: 'ping-pong',
      title: '乒乓',
      originalTitle: 'ピンポン THE ANIMATION',
      cover: '/images/gallery-desk.svg',
      status: 'planned',
      watchedEpisodes: 0,
      totalEpisodes: 11,
      rating: 4.8,
      year: '2014',
      genres: ['运动', '青春', '汤浅政明'],
      review: '口碑封神的青春群像神作，留给周末一口气补完。',
      link: 'https://bgm.tv/subject/93739',
    },
  ],
};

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
  bangumiUid: '',
  items: [
    {
      id: 'bocchi-the-rock',
      title: '孤独摇滚！',
      originalTitle: 'ぼっち・ざ・ろっく！',
      cover: '/images/anime-bocchi.jpg',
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
      id: 'chou-kaguyahime',
      title: '超辉夜姬！',
      originalTitle: '超かぐや姫！',
      cover: '/images/anime-kaguya.jpg',
      status: 'completed',
      watchedEpisodes: 1,
      totalEpisodes: 1,
      rating: 4.8,
      year: '2026',
      genres: ['原创', '音乐', '奇幻', '剧场版'],
      review: '以现代虚拟空间与音乐 Live 重构《竹取物语》，山下清悟的动态作画与豪华 VOCALOID 曲目阵容视听体验拉满。',
      link: 'https://bgm.tv/subject/604826',
    },
  ],
};

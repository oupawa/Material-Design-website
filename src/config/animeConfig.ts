import animeItemsData from '../data/anime.json';

export type AnimeStatus = 'watching' | 'completed' | 'planned' | 'onhold';

export interface AnimeItem {
  id: string;
  title: string;
  originalTitle: string;
  cover: string;
  status: AnimeStatus;
  watchedEpisodes: number;
  totalEpisodes: number;
  rating: number; // out of 10 (Bangumi 10-point scale)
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
  items: animeItemsData as AnimeItem[],
};

import playlistsJson from '../data/playlists.json';

export interface MusicTrack {
  id: string;
  title: string;
  artist: string;
  album: string;
  duration: number; // seconds (0 means read dynamically from <audio> metadata)
  cover: string;
  src?: string;
  lrc?: string;
  songId?: string;
  synthPreset?: 'lofi' | 'starlight' | 'rainy' | 'aurora';
}

export type MusicServer = 'netease' | 'tencent' | 'kugou' | 'baidu' | 'kuwo';
export type MusicSourceType = 'playlist' | 'song' | 'album' | 'artist';

export interface MusicPlaylistSource {
  id: string;
  name: string;
  description: string;
  server: MusicServer;
  type: MusicSourceType;
  metingId: string;
  tag: string;
  custom?: boolean;
}

export interface MetingConfig {
  server: MusicServer;
  type: MusicSourceType;
  id: string;
  /** Ordered public/self-hosted Meting API templates with automatic failover */
  apis: string[];
}

export interface MusicConfig {
  enabled: boolean;
  mode: 'meting' | 'local';
  defaultVolume: number;
  meting: MetingConfig;
  /** Curated multi-playlist list managed via src/data/playlists.json & /admin */
  playlists: MusicPlaylistSource[];
  /** Local fallback tracks when mode === 'local' or remote APIs are unreachable */
  tracks: MusicTrack[];
}

const curatedPlaylists: MusicPlaylistSource[] = (
  Array.isArray(playlistsJson) ? playlistsJson : []
).map((item: any, idx: number) => ({
  id: String(item?.id || `playlist-${idx + 1}`),
  name: String(item?.name || `精选歌单 ${idx + 1}`),
  description: String(item?.description || ''),
  server: (['netease', 'tencent', 'kugou', 'baidu', 'kuwo'].includes(item?.server)
    ? item.server
    : 'netease') as MusicServer,
  type: (['playlist', 'song', 'album', 'artist'].includes(item?.type)
    ? item.type
    : 'playlist') as MusicSourceType,
  metingId: String(item?.metingId || '8049684015'),
  tag: String(item?.tag || '精选'),
}));

const primaryPlaylist = curatedPlaylists[0] ?? {
  id: 'sonetto-default',
  name: 'Tranquil Repose · 常听循环',
  description: '站长日常精选网易云歌单',
  server: 'netease' as MusicServer,
  type: 'playlist' as MusicSourceType,
  metingId: '8049684015',
  tag: '常听',
};

export const musicConfig: MusicConfig = {
  enabled: true,
  mode: 'meting',
  defaultVolume: 0.65,
  meting: {
    server: primaryPlaylist.server,
    type: primaryPlaylist.type,
    id: primaryPlaylist.metingId,
    apis: [
      'https://api.injahow.cn/meting/?server=:server&type=:type&id=:id',
      'https://api.qijieya.cn/meting/?server=:server&type=:type&id=:id',
      'https://api.i-meto.com/meting/api?server=:server&type=:type&id=:id',
    ],
  },
  playlists: curatedPlaylists.length > 0 ? curatedPlaylists : [primaryPlaylist],
  tracks: [
    {
      id: 'material-dawn',
      title: 'Material Dawn (Offline Fallback)',
      artist: 'Sonetto Ambient',
      album: 'Tranquil Repose',
      duration: 184,
      cover: '/images/cover-m3.jpg',
      synthPreset: 'lofi',
    },
    {
      id: 'cloudflare-drift',
      title: 'Edge Horizon (Offline Fallback)',
      artist: 'Sonetto Ambient',
      album: 'Tranquil Repose',
      duration: 212,
      cover: '/images/cover-edge.jpg',
      synthPreset: 'starlight',
    },
  ],
};

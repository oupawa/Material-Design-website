export interface MusicTrack {
  id: string;
  title: string;
  artist: string;
  album: string;
  duration: number; // seconds (0 means read dynamically from <audio> metadata)
  cover: string;
  src?: string;
  lrc?: string;
  synthPreset?: 'lofi' | 'starlight' | 'rainy' | 'aurora';
}

export interface MetingConfig {
  server: 'netease' | 'tencent' | 'kugou' | 'baidu' | 'kuwo';
  type: 'playlist' | 'song' | 'album' | 'artist';
  id: string;
  /** Ordered public/self-hosted Meting API templates with automatic failover */
  apis: string[];
}

export interface MusicConfig {
  enabled: boolean;
  mode: 'meting' | 'local';
  defaultVolume: number;
  meting: MetingConfig;
  /** Local fallback tracks when mode === 'local' or remote APIs are unreachable */
  tracks: MusicTrack[];
}

export const musicConfig: MusicConfig = {
  enabled: true,
  mode: 'meting',
  defaultVolume: 0.65,
  meting: {
    server: 'netease',
    type: 'playlist',
    id: '8049684015',
    apis: [
      'https://api.injahow.cn/meting/?server=:server&type=:type&id=:id',
      'https://api.qijieya.cn/meting/?server=:server&type=:type&id=:id',
      'https://api.i-meto.com/meting/api?server=:server&type=:type&id=:id',
    ],
  },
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

export interface MusicTrack {
  id: string;
  title: string;
  artist: string;
  album: string;
  duration: number; // seconds
  cover: string;
  /** Optional real MP3/OGG/M4A URL. When empty, plays built-in ambient Web Audio synth melody! */
  src?: string;
  /** Built-in ambient preset when src is empty */
  synthPreset?: 'lofi' | 'starlight' | 'rainy' | 'aurora';
}

export interface MusicConfig {
  enabled: boolean;
  defaultVolume: number;
  /** Optional Meting API URL for Netease/QQ Music playlists */
  metingApi?: string;
  tracks: MusicTrack[];
}

export const musicConfig: MusicConfig = {
  enabled: true,
  defaultVolume: 0.45,
  metingApi: '',
  tracks: [
    {
      id: 'material-dawn',
      title: 'Material Dawn (Ambient)',
      artist: 'Lumina Synth',
      album: 'Tonal Echoes',
      duration: 184,
      cover: '/images/cover-m3.jpg',
      synthPreset: 'lofi',
    },
    {
      id: 'cloudflare-drift',
      title: 'Edge Horizon',
      artist: 'Lumina Synth',
      album: 'Global Latency',
      duration: 212,
      cover: '/images/cover-edge.jpg',
      synthPreset: 'starlight',
    },
    {
      id: 'kyoto-rain',
      title: 'Evening Drizzle',
      artist: 'Lumina Synth',
      album: 'Quiet Focus',
      duration: 196,
      cover: '/images/hero-banner.jpg',
      synthPreset: 'rainy',
    },
    {
      id: 'aurora-coding',
      title: 'Midnight Compile',
      artist: 'Lumina Synth',
      album: 'Late Night Flow',
      duration: 228,
      cover: '/images/avatar.png',
      synthPreset: 'aurora',
    },
  ],
};

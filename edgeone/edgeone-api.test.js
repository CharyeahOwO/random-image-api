import { describe, expect, it } from 'vitest';
import onRequest from './edge-functions/image/api/[[default]].js';
import healthHandler from './edge-functions/image/health.js';

const manifest = {
  version: 1,
  imageCount: 3,
  galleryCount: 2,
  galleries: [
    { name: 'anime', label: 'Anime', total: 2, pc: 1, mobile: 1 },
    { name: 'nature', label: '', total: 1, pc: 1, mobile: 0 }
  ],
  images: [
    {
      key: 'images/anime/pc/pc.webp',
      path: '/image/images/anime/pc/pc.webp',
      gallery: 'anime',
      device: 'pc',
      filename: 'pc.webp',
      size: 10,
      width: 1920,
      height: 1080,
      type: 'webp',
      mtimeMs: 3
    },
    {
      key: 'images/anime/mobile/mobile.webp',
      path: '/image/images/anime/mobile/mobile.webp',
      gallery: 'anime',
      device: 'mobile',
      filename: 'mobile.webp',
      size: 11,
      width: 1080,
      height: 1920,
      type: 'webp',
      mtimeMs: 2
    },
    {
      key: 'images/nature/pc/nature.jpg',
      path: '/image/images/nature/pc/nature.jpg',
      gallery: 'nature',
      device: 'pc',
      filename: 'nature.jpg',
      size: 12,
      width: 1600,
      height: 900,
      type: 'jpg',
      mtimeMs: 1
    }
  ],
  generatedAt: '2026-05-27T00:00:00.000Z'
};

function createContext(url, env = {}) {
  return {
    request: new Request(url),
    env: {
      MANIFEST_JSON: JSON.stringify(manifest),
      MANIFEST_CACHE_SECONDS: '0',
      ...env
    }
  };
}

async function fetchJson(url, env) {
  const response = await onRequest(createContext(url, env));
  return { response, data: await response.json() };
}

describe('EdgeOne Pages random image API', () => {
  it('returns JSON for a selected gallery and device', async () => {
    const { response, data } = await fetchJson('https://img.example.com/image/api/random?gallery=anime&device=mobile&type=json');

    expect(response.status).toBe(200);
    expect(data.url).toBe('https://img.example.com/image/images/anime/mobile/mobile.webp');
    expect(data.gallery).toBe('anime');
    expect(data.device).toBe('mobile');
    expect(data.total).toBe(1);
  });

  it('keeps type=pc compatibility as a redirect device shortcut', async () => {
    const response = await onRequest(createContext('https://img.example.com/image/api/random?gallery=nature&type=pc'));

    expect(response.status).toBe(302);
    expect(response.headers.get('Location')).toBe('https://img.example.com/image/images/nature/pc/nature.jpg');
  });

  it('returns galleries and stats from the manifest', async () => {
    const galleries = await fetchJson('https://img.example.com/image/api/galleries');
    const stats = await fetchJson('https://img.example.com/image/api/stats');

    expect(galleries.data.galleries).toHaveLength(2);
    expect(stats.data.imageCount).toBe(3);
    expect(stats.data.galleryCount).toBe(2);
  });

  it('lists images by gallery and device', async () => {
    const { response, data } = await fetchJson('https://img.example.com/image/api/list?gallery=anime&device=pc&limit=10');

    expect(response.status).toBe(200);
    expect(data.total).toBe(1);
    expect(data.images[0].url).toBe('https://img.example.com/image/images/anime/pc/pc.webp');
    expect(data.images[0].total).toBeUndefined();
  });

  it('returns health information', async () => {
    const response = await healthHandler(createContext('https://img.example.com/image/health'));
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.status).toBe('ok');
    expect(data.imageCount).toBe(3);
  });

  it('returns clear validation errors', async () => {
    const { response, data } = await fetchJson('https://img.example.com/image/api/random?gallery=../bad&type=json');

    expect(response.status).toBe(400);
    expect(data.error).toBe('非法图库名');
  });
});

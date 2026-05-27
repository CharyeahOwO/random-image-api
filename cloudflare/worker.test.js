import { describe, expect, it, vi } from 'vitest';
import worker from './worker.js';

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

function r2Object(body, headers = {}) {
  return {
    body,
    size: typeof body === 'string' ? body.length : undefined,
    httpEtag: '"test-etag"',
    text: async () => body,
    writeHttpMetadata(target) {
      for (const [key, value] of Object.entries(headers)) {
        target.set(key, value);
      }
    }
  };
}

function createEnv(files = {}) {
  const bucket = {
    get: vi.fn(async (key) => {
      if (key === 'manifest.json') return r2Object(JSON.stringify(manifest), { 'Content-Type': 'application/json' });
      if (files[key]) return r2Object(files[key].body, files[key].headers);
      return null;
    })
  };
  return {
    IMAGE_BUCKET: bucket,
    MANIFEST_CACHE_SECONDS: '0',
    IMAGE_KEY_PREFIX: 'images'
  };
}

async function fetchJson(url, env = createEnv()) {
  const response = await worker.fetch(new Request(url), env);
  return { response, data: await response.json() };
}

describe('Cloudflare Worker random image API', () => {
  it('returns JSON for a selected gallery and device', async () => {
    const { response, data } = await fetchJson('https://img.example.com/image/api/random?gallery=anime&device=mobile&type=json');

    expect(response.status).toBe(200);
    expect(data.url).toBe('https://img.example.com/image/images/anime/mobile/mobile.webp');
    expect(data.gallery).toBe('anime');
    expect(data.device).toBe('mobile');
    expect(data.total).toBe(1);
  });

  it('keeps type=mobile compatibility as a redirect device shortcut', async () => {
    const env = createEnv();
    const response = await worker.fetch(new Request('https://img.example.com/image/api/random?gallery=anime&type=mobile'), env);

    expect(response.status).toBe(302);
    expect(response.headers.get('Location')).toBe('https://img.example.com/image/images/anime/mobile/mobile.webp');
  });

  it('returns galleries and stats from the manifest', async () => {
    const galleries = await fetchJson('https://img.example.com/image/api/galleries');
    const stats = await fetchJson('https://img.example.com/image/api/stats');

    expect(galleries.data.galleries).toHaveLength(2);
    expect(stats.data.imageCount).toBe(3);
    expect(stats.data.galleryCount).toBe(2);
  });

  it('serves image objects from R2 for static image paths', async () => {
    const env = createEnv({
      'images/anime/pc/pc.webp': {
        body: 'image-body',
        headers: { 'Content-Type': 'image/webp' }
      }
    });

    const response = await worker.fetch(new Request('https://img.example.com/image/images/anime/pc/pc.webp'), env);

    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('image/webp');
    expect(response.headers.get('Cache-Control')).toContain('max-age=31536000');
    expect(await response.text()).toBe('image-body');
    expect(env.IMAGE_BUCKET.get).toHaveBeenCalledWith('images/anime/pc/pc.webp');
  });

  it('returns clear validation errors', async () => {
    const { response, data } = await fetchJson('https://img.example.com/image/api/random?gallery=../bad&type=json');

    expect(response.status).toBe(400);
    expect(data.error).toBe('非法图库名');
  });
});

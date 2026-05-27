const DEFAULT_BASE_PATH = '/image';
const DEFAULT_MANIFEST_KEY = 'manifest.json';
const DEFAULT_IMAGE_KEY_PREFIX = 'images';
const DEFAULT_MANIFEST_CACHE_SECONDS = 60;
const DEFAULT_STATIC_CACHE_SECONDS = 31536000;

const DEVICE_NAMES = ['pc', 'mobile'];
const IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif']);
const GALLERY_NAME_PATTERN = /^[a-z0-9_-]+$/;

const API_CACHE_CONTROL = 'no-store, no-cache, must-revalidate, proxy-revalidate';

let cachedManifest = null;
let cachedManifestAt = 0;
let cachedManifestKey = '';

function trimSlashes(value) {
  return String(value || '').replace(/^\/+|\/+$/g, '');
}

function normalizeBasePath(value) {
  const raw = String(value || DEFAULT_BASE_PATH).trim();
  const withSlash = raw.startsWith('/') ? raw : `/${raw}`;
  return withSlash.replace(/\/+$/g, '') || DEFAULT_BASE_PATH;
}

function normalizeBaseUrl(value, fallback) {
  return String(value || fallback).replace(/\/+$/g, '');
}

function imageKeyPrefix(env) {
  return trimSlashes(env.IMAGE_KEY_PREFIX || DEFAULT_IMAGE_KEY_PREFIX);
}

function manifestKey(env) {
  return trimSlashes(env.MANIFEST_KEY || DEFAULT_MANIFEST_KEY) || DEFAULT_MANIFEST_KEY;
}

function toInt(value, fallback, min = 1) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < min) return fallback;
  return parsed;
}

function corsHeaders(cacheControl = API_CACHE_CONTROL) {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Range',
    'Access-Control-Expose-Headers': 'Location, Content-Length, Content-Type, Cache-Control, ETag',
    'Cache-Control': cacheControl
  };
}

function apiHeaders(extra = {}) {
  return {
    ...corsHeaders(API_CACHE_CONTROL),
    Pragma: 'no-cache',
    Expires: '0',
    ...extra
  };
}

function jsonResponse(request, data, status = 200, extraHeaders = {}) {
  return new Response(request.method === 'HEAD' ? null : JSON.stringify(data, null, 2), {
    status,
    headers: apiHeaders({
      'Content-Type': 'application/json; charset=utf-8',
      ...extraHeaders
    })
  });
}

function errorResponse(request, status, message, extra = {}) {
  return jsonResponse(request, { error: message, ...extra }, status);
}

function optionsResponse() {
  return new Response(null, {
    status: 204,
    headers: corsHeaders(API_CACHE_CONTROL)
  });
}

function isValidGalleryName(name) {
  return typeof name === 'string' && GALLERY_NAME_PATTERN.test(name);
}

function isValidDevice(device) {
  return DEVICE_NAMES.includes(device);
}

function parseDevice(value, fallback = 'all') {
  if (!value) return fallback;
  if (value === 'all' || isValidDevice(value)) return value;
  return null;
}

function parseRandomQuery(searchParams) {
  const rawType = searchParams.get('type');
  const type = ['image', 'json', 'redirect'].includes(rawType) ? rawType : 'redirect';
  const deviceValue = searchParams.get('device') || (isValidDevice(rawType) ? rawType : undefined);
  return {
    device: parseDevice(deviceValue, 'all'),
    type
  };
}

function parseLimit(value) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < 1) return 100;
  return Math.min(parsed, 100);
}

function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

function extensionFromFilename(filename) {
  const match = /\.([a-z0-9]+)$/i.exec(filename || '');
  if (!match) return '';
  const ext = match[1].toLowerCase();
  return ext === 'jpeg' ? 'jpg' : ext;
}

function contentTypeFromFilename(filename) {
  const ext = extensionFromFilename(filename);
  if (ext === 'jpg') return 'image/jpeg';
  if (ext === 'png') return 'image/png';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'gif') return 'image/gif';
  if (ext === 'avif') return 'image/avif';
  return 'application/octet-stream';
}

function publicImagePath(env, gallery, device, filename) {
  const basePath = normalizeBasePath(env.BASE_PATH);
  return `${basePath}/images/${encodeURIComponent(gallery)}/${encodeURIComponent(device)}/${encodeURIComponent(filename)}`;
}

function buildImageKey(env, gallery, device, filename) {
  const prefix = imageKeyPrefix(env);
  const parts = [prefix, gallery, device, filename].filter(Boolean);
  return parts.join('/');
}

function imageUrl(request, env, image) {
  const baseUrl = normalizeBaseUrl(env.PUBLIC_BASE_URL, new URL(request.url).origin);
  return `${baseUrl}${image.path}`;
}

function normalizeImage(env, image) {
  if (!image || !image.gallery || !image.device || !image.filename) return null;
  if (!isValidGalleryName(image.gallery) || !isValidDevice(image.device)) return null;

  const type = image.type || extensionFromFilename(image.filename);
  if (!IMAGE_EXTENSIONS.has(type === 'jpg' ? 'jpg' : type)) return null;

  return {
    key: image.key || buildImageKey(env, image.gallery, image.device, image.filename),
    path: image.path || publicImagePath(env, image.gallery, image.device, image.filename),
    gallery: image.gallery,
    device: image.device,
    filename: image.filename,
    size: Number.isFinite(image.size) ? image.size : null,
    width: Number.isFinite(image.width) ? image.width : null,
    height: Number.isFinite(image.height) ? image.height : null,
    type,
    mtimeMs: Number.isFinite(image.mtimeMs) ? image.mtimeMs : 0
  };
}

function computeGalleries(images, labels = {}) {
  const byName = new Map();
  for (const image of images) {
    if (!byName.has(image.gallery)) {
      byName.set(image.gallery, {
        name: image.gallery,
        label: labels[image.gallery]?.label || labels[image.gallery] || '',
        total: 0,
        pc: 0,
        mobile: 0
      });
    }
    const gallery = byName.get(image.gallery);
    gallery.total += 1;
    gallery[image.device] += 1;
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function normalizeManifest(env, rawManifest) {
  const images = Array.isArray(rawManifest.images)
    ? rawManifest.images.map((image) => normalizeImage(env, image)).filter(Boolean)
    : [];
  images.sort((a, b) => b.mtimeMs - a.mtimeMs);

  const galleries = Array.isArray(rawManifest.galleries) && rawManifest.galleries.length > 0
    ? rawManifest.galleries.map((gallery) => ({
      name: gallery.name,
      label: gallery.label || '',
      total: Number.isFinite(gallery.total) ? gallery.total : 0,
      pc: Number.isFinite(gallery.pc) ? gallery.pc : 0,
      mobile: Number.isFinite(gallery.mobile) ? gallery.mobile : 0
    })).filter((gallery) => isValidGalleryName(gallery.name))
    : computeGalleries(images, rawManifest.galleryLabels || {});

  return {
    version: rawManifest.version || 1,
    imageCount: Number.isFinite(rawManifest.imageCount) ? rawManifest.imageCount : images.length,
    galleryCount: Number.isFinite(rawManifest.galleryCount) ? rawManifest.galleryCount : galleries.length,
    galleries,
    images,
    generatedAt: rawManifest.generatedAt || new Date(0).toISOString()
  };
}

async function loadManifest(env, force = false) {
  if (!env.IMAGE_BUCKET) {
    const error = new Error('R2 bucket binding IMAGE_BUCKET is not configured');
    error.status = 500;
    throw error;
  }

  const key = manifestKey(env);
  const cacheSeconds = toInt(env.MANIFEST_CACHE_SECONDS, DEFAULT_MANIFEST_CACHE_SECONDS, 0);
  const now = Date.now();
  if (!force && cacheSeconds > 0 && cachedManifest && cachedManifestKey === key && now - cachedManifestAt < cacheSeconds * 1000) {
    return cachedManifest;
  }

  const object = await env.IMAGE_BUCKET.get(key);
  if (!object) {
    const error = new Error(`Manifest not found in R2: ${key}`);
    error.status = 500;
    throw error;
  }

  let parsed;
  try {
    parsed = JSON.parse(await object.text());
  } catch {
    const error = new Error(`Manifest is not valid JSON: ${key}`);
    error.status = 500;
    throw error;
  }

  cachedManifest = normalizeManifest(env, parsed);
  cachedManifestAt = now;
  cachedManifestKey = key;
  return cachedManifest;
}

function filterImages(manifest, { gallery, device }) {
  let images = manifest.images;
  if (gallery) images = images.filter((image) => image.gallery === gallery);
  if (device && device !== 'all') images = images.filter((image) => image.device === device);
  return images;
}

function randomIndex(length) {
  if (length <= 1) return 0;
  if (globalThis.crypto?.getRandomValues) {
    const value = new Uint32Array(1);
    globalThis.crypto.getRandomValues(value);
    return value[0] % length;
  }
  return Math.floor(Math.random() * length);
}

function publicImageJson(request, env, image, total) {
  return {
    url: imageUrl(request, env, image),
    gallery: image.gallery,
    device: image.device,
    filename: image.filename,
    size: image.size,
    width: image.width,
    height: image.height,
    type: image.type,
    total
  };
}

async function sendR2Image(request, env, image, cacheControl) {
  const object = await env.IMAGE_BUCKET.get(image.key);
  if (!object) {
    return errorResponse(request, 404, '图片文件不存在于 R2', { key: image.key });
  }

  const headers = new Headers(corsHeaders(cacheControl));
  if (typeof object.writeHttpMetadata === 'function') {
    object.writeHttpMetadata(headers);
  }
  if (!headers.has('Content-Type')) {
    headers.set('Content-Type', contentTypeFromFilename(image.filename));
  }
  if (object.httpEtag) {
    headers.set('ETag', object.httpEtag);
  }
  if (object.size && !headers.has('Content-Length')) {
    headers.set('Content-Length', String(object.size));
  }

  return new Response(request.method === 'HEAD' ? null : object.body, {
    status: 200,
    headers
  });
}

function redirectResponse(request, location) {
  return new Response(null, {
    status: 302,
    headers: apiHeaders({ Location: location })
  });
}

async function randomHandler(request, env, galleryFromPath) {
  const url = new URL(request.url);
  const gallery = galleryFromPath || url.searchParams.get('gallery') || '';
  const { device, type } = parseRandomQuery(url.searchParams);

  if (gallery && !isValidGalleryName(gallery)) {
    return errorResponse(request, 400, '非法图库名');
  }
  if (!device) {
    return errorResponse(request, 400, 'device 只能是 pc、mobile 或 all');
  }

  const manifest = await loadManifest(env);
  const images = filterImages(manifest, { gallery, device });
  if (images.length === 0) {
    return errorResponse(request, 404, '没有可用图片', { total: 0 });
  }

  const image = images[randomIndex(images.length)];
  if (type === 'json') {
    return jsonResponse(request, publicImageJson(request, env, image, images.length));
  }
  if (type === 'image') {
    return sendR2Image(request, env, image, API_CACHE_CONTROL);
  }
  return redirectResponse(request, imageUrl(request, env, image));
}

async function galleriesHandler(request, env) {
  const manifest = await loadManifest(env);
  return jsonResponse(request, { galleries: manifest.galleries });
}

async function listHandler(request, env) {
  const url = new URL(request.url);
  const gallery = url.searchParams.get('gallery') || '';
  const device = parseDevice(url.searchParams.get('device'), 'all');

  if (gallery && !isValidGalleryName(gallery)) {
    return errorResponse(request, 400, '非法图库名');
  }
  if (!device) {
    return errorResponse(request, 400, 'device 只能是 pc、mobile 或 all');
  }

  const limit = parseLimit(url.searchParams.get('limit'));
  const manifest = await loadManifest(env);
  const images = filterImages(manifest, { gallery, device }).slice(0, limit);
  return jsonResponse(request, {
    total: images.length,
    limit,
    images: images.map((image) => {
      const { total, ...rest } = publicImageJson(request, env, image, undefined);
      return rest;
    })
  });
}

async function statsHandler(request, env) {
  const manifest = await loadManifest(env);
  return jsonResponse(request, {
    imageCount: manifest.imageCount,
    galleryCount: manifest.galleryCount,
    galleries: manifest.galleries,
    generatedAt: manifest.generatedAt
  });
}

async function healthHandler(request, env) {
  const manifest = await loadManifest(env);
  return jsonResponse(request, {
    status: 'ok',
    imageCount: manifest.imageCount,
    galleryCount: manifest.galleryCount,
    timestamp: new Date().toISOString()
  });
}

function stripBasePath(pathname, env) {
  const basePath = normalizeBasePath(env.BASE_PATH);
  if (pathname === basePath) return '/';
  if (pathname.startsWith(`${basePath}/`)) return pathname.slice(basePath.length);
  return null;
}

function staticImageFromPath(pathname, env) {
  const prefix = '/images/';
  if (!pathname.startsWith(prefix)) return null;

  const parts = pathname.slice(prefix.length).split('/');
  if (parts.length !== 3) return null;

  const [rawGallery, rawDevice, rawFilename] = parts;
  const gallery = safeDecode(rawGallery);
  const device = safeDecode(rawDevice);
  const filename = safeDecode(rawFilename);

  if (!gallery || !device || !filename) return null;
  if (!isValidGalleryName(gallery) || !isValidDevice(device)) return null;
  if (filename.includes('/') || filename.includes('\\') || filename === '.' || filename === '..') return null;

  const type = extensionFromFilename(filename);
  if (!IMAGE_EXTENSIONS.has(type)) return null;

  return {
    key: buildImageKey(env, gallery, device, filename),
    path: publicImagePath(env, gallery, device, filename),
    gallery,
    device,
    filename,
    type
  };
}

async function handleRequest(request, env) {
  if (request.method === 'OPTIONS') return optionsResponse();
  if (!['GET', 'HEAD'].includes(request.method)) {
    return errorResponse(request, 405, 'Method Not Allowed');
  }

  const url = new URL(request.url);
  const pathname = stripBasePath(url.pathname, env);
  if (pathname === null) {
    return errorResponse(request, 404, 'Not Found');
  }

  if (pathname === '/' || pathname === '/health') {
    return healthHandler(request, env);
  }
  if (pathname === '/api/random') {
    return randomHandler(request, env);
  }
  if (pathname === '/api/galleries') {
    return galleriesHandler(request, env);
  }
  if (pathname === '/api/list') {
    return listHandler(request, env);
  }
  if (pathname === '/api/stats') {
    return statsHandler(request, env);
  }
  if (pathname.startsWith('/api/')) {
    const gallery = safeDecode(pathname.slice('/api/'.length));
    if (!gallery || gallery.includes('/')) {
      return errorResponse(request, 404, 'Not Found');
    }
    return randomHandler(request, env, gallery);
  }

  const staticImage = staticImageFromPath(pathname, env);
  if (staticImage) {
    const cacheSeconds = toInt(env.STATIC_CACHE_SECONDS, DEFAULT_STATIC_CACHE_SECONDS, 0);
    return sendR2Image(request, env, staticImage, `public, max-age=${cacheSeconds}, immutable`);
  }

  return errorResponse(request, 404, 'Not Found');
}

export default {
  async fetch(request, env) {
    try {
      return await handleRequest(request, env);
    } catch (error) {
      return errorResponse(request, error.status || 500, error.message || 'Internal Server Error');
    }
  }
};

export const __workerInternals = {
  normalizeManifest,
  parseRandomQuery,
  staticImageFromPath,
  stripBasePath
};

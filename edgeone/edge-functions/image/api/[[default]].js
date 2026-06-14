import embeddedManifest from './manifest-data.js';
const DEFAULT_BASE_PATH = '/image';
const DEFAULT_MANIFEST_CACHE_SECONDS = 60;
const DEFAULT_STATIC_CACHE_SECONDS = 31536000;

const DEVICE_NAMES = ['pc', 'mobile'];
const IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif']);
const GALLERY_NAME_PATTERN = /^[a-z0-9_-]+$/;
const API_CACHE_CONTROL = 'no-store, no-cache, must-revalidate, proxy-revalidate';

let cachedManifest = null;
let cachedManifestAt = 0;
let cachedManifestSource = '';

function trimSlashes(value) {
  return String(value || '').replace(/^\/+|\/+$/g, '');
}

function normalizeBasePath(value) {
  const raw = String(value || DEFAULT_BASE_PATH).trim();
  const withSlash = raw.startsWith('/') ? raw : `/${raw}`;
  return withSlash.replace(/\/+$/g, '') || DEFAULT_BASE_PATH;
}

function normalizePath(value, fallback = '/') {
  const raw = String(value || fallback).trim();
  const withSlash = raw.startsWith('/') ? raw : `/${raw}`;
  return withSlash.replace(/\/+$/g, '') || '/';
}

function normalizeBaseUrl(value, fallback) {
  return String(value || fallback).replace(/\/+$/g, '');
}

function isHttpUrl(value) {
  return /^https?:\/\//i.test(String(value || ''));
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

function methodAllowed(request) {
  return ['GET', 'HEAD'].includes(request.method);
}

function isValidGalleryName(name) {
  return typeof name === 'string' && GALLERY_NAME_PATTERN.test(name);
}

function isValidDevice(device) {
  return DEVICE_NAMES.includes(device);
}

function isSafeFilename(filename) {
  return (
    typeof filename === 'string' &&
    filename.length > 0 &&
    filename !== '.' &&
    filename !== '..' &&
    !filename.includes('/') &&
    !filename.includes('\\')
  );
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

function publicImagePath(imagePathPrefix, gallery, device, filename) {
  const prefix = normalizePath(imagePathPrefix, `${DEFAULT_BASE_PATH}/images`);
  return `${prefix}/${encodeURIComponent(gallery)}/${encodeURIComponent(device)}/${encodeURIComponent(filename)}`;
}

function imageObjectKey(prefix, gallery, device, filename) {
  return [trimSlashes(prefix), gallery, device, filename].filter(Boolean).join('/');
}

function joinedImageUrl(baseUrl, gallery, device, filename) {
  if (!baseUrl) return '';
  return `${normalizeBaseUrl(baseUrl, '')}/${encodeURIComponent(gallery)}/${encodeURIComponent(device)}/${encodeURIComponent(filename)}`;
}

function absoluteUrl(request, env, value) {
  if (isHttpUrl(value)) return value;
  const baseUrl = normalizeBaseUrl(env.PUBLIC_BASE_URL, new URL(request.url).origin);
  const path = String(value || '').startsWith('/') ? value : `/${value || ''}`;
  return `${baseUrl}${path}`;
}

function imageUrl(request, env, image) {
  return image.url ? absoluteUrl(request, env, image.url) : absoluteUrl(request, env, image.path);
}

function normalizeImage(env, rawManifest, image) {
  if (!image || !image.gallery || !image.device || !image.filename) return null;
  if (!isValidGalleryName(image.gallery) || !isValidDevice(image.device) || !isSafeFilename(image.filename)) return null;

  const type = image.type || extensionFromFilename(image.filename);
  if (!IMAGE_EXTENSIONS.has(type)) return null;

  const imagePathPrefix = rawManifest.imagePathPrefix || `${normalizeBasePath(env.BASE_PATH)}/images`;
  const keyPrefix = rawManifest.imageKeyPrefix || env.IMAGE_KEY_PREFIX || 'images';
  const baseUrl = image.url ? '' : (rawManifest.imageBaseUrl || env.IMAGE_BASE_URL || '');

  return {
    key: image.key || imageObjectKey(keyPrefix, image.gallery, image.device, image.filename),
    path: image.path || publicImagePath(imagePathPrefix, image.gallery, image.device, image.filename),
    url: image.url || joinedImageUrl(baseUrl, image.gallery, image.device, image.filename),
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
  const source = rawManifest && typeof rawManifest === 'object' ? rawManifest : {};
  const images = Array.isArray(source.images)
    ? source.images.map((image) => normalizeImage(env, source, image)).filter(Boolean)
    : [];
  images.sort((a, b) => b.mtimeMs - a.mtimeMs);

  const galleries = Array.isArray(source.galleries) && source.galleries.length > 0
    ? source.galleries.map((gallery) => ({
      name: gallery.name,
      label: gallery.label || '',
      total: Number.isFinite(gallery.total) ? gallery.total : 0,
      pc: Number.isFinite(gallery.pc) ? gallery.pc : 0,
      mobile: Number.isFinite(gallery.mobile) ? gallery.mobile : 0
    })).filter((gallery) => isValidGalleryName(gallery.name))
    : computeGalleries(images, source.galleryLabels || {});

  return {
    version: source.version || 1,
    imageCount: Number.isFinite(source.imageCount) ? source.imageCount : images.length,
    galleryCount: Number.isFinite(source.galleryCount) ? source.galleryCount : galleries.length,
    galleries,
    images,
    generatedAt: source.generatedAt || new Date(0).toISOString()
  };
}

function manifestPath(env) {
  return normalizePath(env.MANIFEST_PATH || `${normalizeBasePath(env.BASE_PATH)}/manifest.json`);
}

function manifestSource(request, env) {
  if (env.MANIFEST_JSON) return 'inline:MANIFEST_JSON';
  if (env.MANIFEST_URL) return absoluteUrl(request, env, env.MANIFEST_URL);
  return absoluteUrl(request, env, manifestPath(env));
}

async function parseManifestJson(source, text) {
  try {
    return JSON.parse(text);
  } catch {
    const error = new Error(`Manifest is not valid JSON: ${source}`);
    error.status = 500;
    throw error;
  }
}

async function fetchManifestJson(request, env, source) {
  if (env.MANIFEST_JSON) {
    return parseManifestJson(source, env.MANIFEST_JSON);
  }

  if (embeddedManifest) {
    return embeddedManifest;
  }

  const response = await fetch(source, {
    headers: { Accept: 'application/json' }
  });
  if (!response.ok) {
    const error = new Error(`Manifest fetch failed: ${source} (${response.status})`);
    error.status = 500;
    throw error;
  }
  return parseManifestJson(source, await response.text());
}

async function loadManifest(context, force = false) {
  const request = context.request;
  const env = context.env || {};
  const source = manifestSource(request, env);
  const cacheSeconds = toInt(env.MANIFEST_CACHE_SECONDS, DEFAULT_MANIFEST_CACHE_SECONDS, 0);
  const now = Date.now();

  if (!force && cacheSeconds > 0 && cachedManifest && cachedManifestSource === source && now - cachedManifestAt < cacheSeconds * 1000) {
    return cachedManifest;
  }

  const rawManifest = await fetchManifestJson(request, env, source);
  cachedManifest = normalizeManifest(env, rawManifest);
  cachedManifestAt = now;
  cachedManifestSource = source;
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

async function imageBodyResponse(context, image) {
  const request = context.request;
  const env = context.env || {};
  const targetUrl = imageUrl(request, env, image);
  const upstream = await fetch(targetUrl, {
    headers: { Accept: contentTypeFromFilename(image.filename) }
  });
  if (!upstream.ok) {
    return errorResponse(request, 502, '图片源站读取失败', { url: targetUrl, status: upstream.status });
  }

  const headers = new Headers(apiHeaders({
    'Content-Type': upstream.headers.get('Content-Type') || contentTypeFromFilename(image.filename)
  }));
  for (const headerName of ['Content-Length', 'ETag', 'Last-Modified']) {
    const value = upstream.headers.get(headerName);
    if (value) headers.set(headerName, value);
  }

  return new Response(request.method === 'HEAD' ? null : upstream.body, {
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

async function randomHandler(context, galleryFromPath) {
  const request = context.request;
  const env = context.env || {};
  const url = new URL(request.url);
  const gallery = galleryFromPath || url.searchParams.get('gallery') || '';
  const { device, type } = parseRandomQuery(url.searchParams);

  if (gallery && !isValidGalleryName(gallery)) {
    return errorResponse(request, 400, '非法图库名');
  }
  if (!device) {
    return errorResponse(request, 400, 'device 只能是 pc、mobile 或 all');
  }

  const manifest = await loadManifest(context);
  const images = filterImages(manifest, { gallery, device });
  if (images.length === 0) {
    return errorResponse(request, 404, '没有可用图片', { total: 0 });
  }

  const image = images[randomIndex(images.length)];
  if (type === 'json') {
    return jsonResponse(request, publicImageJson(request, env, image, images.length));
  }
  if (type === 'image') {
    return imageBodyResponse(context, image);
  }
  return redirectResponse(request, imageUrl(request, env, image));
}

async function galleriesHandler(context) {
  const manifest = await loadManifest(context);
  return jsonResponse(context.request, { galleries: manifest.galleries });
}

async function listHandler(context) {
  const request = context.request;
  const env = context.env || {};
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
  const manifest = await loadManifest(context);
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

async function statsHandler(context) {
  const manifest = await loadManifest(context);
  return jsonResponse(context.request, {
    imageCount: manifest.imageCount,
    galleryCount: manifest.galleryCount,
    galleries: manifest.galleries,
    generatedAt: manifest.generatedAt
  });
}

function apiRoute(pathname, env) {
  const apiBase = `${normalizeBasePath(env.BASE_PATH)}/api`;
  if (pathname === apiBase || pathname === `${apiBase}/`) return '/';
  if (!pathname.startsWith(`${apiBase}/`)) return null;
  const route = `/${pathname.slice(apiBase.length + 1)}`;
  return route === '/' ? route : route.replace(/\/+$/g, '');
}

function routeInfo(request, env) {
  const pathname = new URL(request.url).pathname;
  return apiRoute(pathname, env);
}

async function apiIndexHandler(context) {
  return jsonResponse(context.request, {
    name: 'nyaovo-random-image-api-edgeone',
    endpoints: [
      `${normalizeBasePath((context.env || {}).BASE_PATH)}/api/random`,
      `${normalizeBasePath((context.env || {}).BASE_PATH)}/api/galleries`,
      `${normalizeBasePath((context.env || {}).BASE_PATH)}/api/list`,
      `${normalizeBasePath((context.env || {}).BASE_PATH)}/api/stats`
    ]
  });
}

export async function handleApiRequest(context) {
  const request = context.request;
  const env = context.env || {};
  if (request.method === 'OPTIONS') return optionsResponse();
  if (!methodAllowed(request)) {
    return errorResponse(request, 405, 'Method Not Allowed');
  }

  const route = routeInfo(request, env);
  if (route === null) {
    return errorResponse(request, 404, 'Not Found');
  }

  if (route === '/') return apiIndexHandler(context);
  if (route === '/random') return randomHandler(context);
  if (route === '/galleries') return galleriesHandler(context);
  if (route === '/list') return listHandler(context);
  if (route === '/stats') return statsHandler(context);
  if (route.startsWith('/')) {
    const gallery = safeDecode(route.slice(1));
    if (!gallery || gallery.includes('/')) {
      return errorResponse(request, 404, 'Not Found');
    }
    return randomHandler(context, gallery);
  }

  return errorResponse(request, 404, 'Not Found');
}

export async function handleHealthRequest(context) {
  const request = context.request;
  if (request.method === 'OPTIONS') return optionsResponse();
  if (!methodAllowed(request)) {
    return errorResponse(request, 405, 'Method Not Allowed');
  }

  const manifest = await loadManifest(context);
  return jsonResponse(request, {
    status: 'ok',
    imageCount: manifest.imageCount,
    galleryCount: manifest.galleryCount,
    timestamp: new Date().toISOString()
  });
}

export default async function onRequest(context) {
  try {
    return await handleApiRequest(context);
  } catch (error) {
    return errorResponse(context.request, error.status || 500, error.message || 'Internal Server Error');
  }
}

export const __edgeOneInternals = {
  normalizeManifest,
  parseRandomQuery,
  apiRoute,
  manifestSource
};

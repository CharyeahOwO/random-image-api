#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { imageSize } from 'image-size';

const DEVICE_NAMES = ['pc', 'mobile'];
const IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif']);
const GALLERY_NAME_PATTERN = /^[a-z0-9_-]+$/;

function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const item = argv[index];
    if (!item.startsWith('--')) continue;
    const key = item.slice(2);
    const next = argv[index + 1];
    if (!next || next.startsWith('--')) {
      args[key] = true;
    } else {
      args[key] = next;
      index += 1;
    }
  }
  return args;
}

function trimSlashes(value) {
  return String(value || '').replace(/^\/+|\/+$/g, '');
}

function normalizeBasePath(value) {
  const raw = String(value || '/image').trim();
  const withSlash = raw.startsWith('/') ? raw : `/${raw}`;
  return withSlash.replace(/\/+$/g, '') || '/image';
}

function normalizePath(value, fallback = '/') {
  const raw = String(value || fallback).trim();
  const withSlash = raw.startsWith('/') ? raw : `/${raw}`;
  return withSlash.replace(/\/+$/g, '') || '/';
}

function normalizeBaseUrl(value) {
  const raw = String(value || '').trim();
  return raw ? raw.replace(/\/+$/g, '') : '';
}

function extensionFromFilename(filename) {
  const match = /\.([a-z0-9]+)$/i.exec(filename || '');
  if (!match) return '';
  const ext = match[1].toLowerCase();
  return ext === 'jpeg' ? 'jpg' : ext;
}

function publicImagePath(imagePathPrefix, gallery, device, filename) {
  return `${imagePathPrefix}/${encodeURIComponent(gallery)}/${encodeURIComponent(device)}/${encodeURIComponent(filename)}`;
}

function imageUrl(imageBaseUrl, gallery, device, filename) {
  if (!imageBaseUrl) return '';
  return `${imageBaseUrl}/${encodeURIComponent(gallery)}/${encodeURIComponent(device)}/${encodeURIComponent(filename)}`;
}

function imageKey(prefix, gallery, device, filename) {
  return [prefix, gallery, device, filename].filter(Boolean).join('/');
}

async function readJson(filePath, fallback) {
  try {
    return JSON.parse(await fs.readFile(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

async function getDimensions(filePath) {
  try {
    const buffer = await fs.readFile(filePath);
    const dimensions = imageSize(buffer);
    return {
      width: dimensions?.width || null,
      height: dimensions?.height || null
    };
  } catch {
    return { width: null, height: null };
  }
}

function emptyGalleryStats(name, label = '') {
  return { name, label, total: 0, pc: 0, mobile: 0 };
}

async function directoryEntries(directory) {
  try {
    return await fs.readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

async function copyImageToStatic(filePath, staticImagesDir, gallery, device, filename) {
  if (!staticImagesDir) return;
  const target = path.join(staticImagesDir, gallery, device, filename);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.copyFile(filePath, target);
}

async function buildManifest({ root, basePath, imagePathPrefix, imageKeyPrefix, imageBaseUrl, staticImagesDir }) {
  const labels = await readJson(path.join(root, 'galleries.json'), {});
  const galleryEntries = await directoryEntries(root);
  const galleries = [];
  const images = [];

  for (const entry of galleryEntries) {
    if (!entry.isDirectory() || !GALLERY_NAME_PATTERN.test(entry.name)) continue;

    const gallery = entry.name;
    const galleryDir = path.join(root, gallery);
    const galleryStats = emptyGalleryStats(gallery, labels[gallery]?.label || '');

    for (const device of DEVICE_NAMES) {
      const deviceDir = path.join(galleryDir, device);
      const fileEntries = await directoryEntries(deviceDir);
      for (const fileEntry of fileEntries) {
        if (!fileEntry.isFile()) continue;

        const filename = fileEntry.name;
        const type = extensionFromFilename(filename);
        if (!IMAGE_EXTENSIONS.has(type)) continue;

        const filePath = path.join(deviceDir, filename);
        const stat = await fs.stat(filePath);
        const dimensions = await getDimensions(filePath);
        await copyImageToStatic(filePath, staticImagesDir, gallery, device, filename);

        const image = {
          key: imageKey(imageKeyPrefix, gallery, device, filename),
          path: publicImagePath(imagePathPrefix, gallery, device, filename),
          gallery,
          device,
          filename,
          size: stat.size,
          width: dimensions.width,
          height: dimensions.height,
          type,
          mtimeMs: stat.mtimeMs
        };
        const url = imageUrl(imageBaseUrl, gallery, device, filename);
        if (url) image.url = url;

        images.push(image);
        galleryStats.total += 1;
        galleryStats[device] += 1;
      }
    }

    galleries.push(galleryStats);
  }

  galleries.sort((a, b) => a.name.localeCompare(b.name));
  images.sort((a, b) => b.mtimeMs - a.mtimeMs);

  const manifest = {
    version: 1,
    target: 'edgeone-pages',
    basePath,
    manifestPath: `${basePath}/manifest.json`,
    imagePathPrefix,
    imageKeyPrefix,
    imageCount: images.length,
    galleryCount: galleries.length,
    galleries,
    images,
    generatedAt: new Date().toISOString()
  };
  if (imageBaseUrl) manifest.imageBaseUrl = imageBaseUrl;
  return manifest;
}

function resolveCopyStatic(value) {
  if (!value) return '';
  if (value === true) return path.resolve(process.cwd(), 'edgeone/public/image/images');
  return path.resolve(process.cwd(), String(value));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const root = path.resolve(process.cwd(), args.root || 'public/images');
  const output = path.resolve(process.cwd(), args.output || 'edgeone/public/image/manifest.json');
  const basePath = normalizeBasePath(args['base-path'] || args.basePath || '/image');
  const imagePathPrefix = normalizePath(args['image-path-prefix'] || args.imagePathPrefix || `${basePath}/images`);
  const imageKeyPrefix = trimSlashes(args['image-key-prefix'] ?? args.imageKeyPrefix ?? 'images');
  const imageBaseUrl = normalizeBaseUrl(args['image-base-url'] || args.imageBaseUrl || '');
  const staticImagesDir = resolveCopyStatic(args['copy-static'] || args.copyStatic || '');
  const pretty = args.pretty !== 'false';

  const manifest = await buildManifest({ root, basePath, imagePathPrefix, imageKeyPrefix, imageBaseUrl, staticImagesDir });
  await fs.mkdir(path.dirname(output), { recursive: true });
  await fs.writeFile(output, `${JSON.stringify(manifest, null, pretty ? 2 : 0)}\n`, 'utf8');

  console.log(`EdgeOne manifest written: ${output}`);
  console.log(`Images: ${manifest.imageCount}, galleries: ${manifest.galleryCount}`);
  if (staticImagesDir) {
    console.log(`Static images copied to: ${staticImagesDir}`);
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});

'use strict';
/**
 * Custom sticker packs: validation, safe rasterization and local storage.
 *
 * Privacy/safety model:
 * - Packs are private to this browser (IndexedDB) by default.
 * - There is deliberately no public pack gallery or public share link for
 *   unreviewed uploads.
 * - PNG/WebP/SVG uploads are decoded locally, checked, resized without
 *   cropping, and re-encoded as bounded transparent WebP/PNG. Raw SVG is
 *   never stored or shared, so scripts/event handlers/external references
 *   in an SVG cannot travel to peers.
 * - Only when a custom sticker is placed on a board does its bounded raster
 *   travel inside that CRDT element op to people already in the room.
 */
(function (root) {
  const LIMITS = Object.freeze({
    maxPacks: 20,
    maxStickersPerPack: 64,
    maxFilesPerBatch: 24,
    maxFileBytes: 8 * 1024 * 1024,
    maxDimension: 4096,
    maxPixels: 16 * 1024 * 1024,
    maxStoredDimension: 512,
    // ~240 KiB decoded. Keeps a shared CRDT op bounded while preserving a
    // crisp 512px transparent sticker.
    maxAssetDataChars: 327680,
    maxPackNameLength: 48,
    maxStickerNameLength: 64,
  });

  function cleanName(value, max) {
    return String(value || '')
      .replace(/[\u0000-\u001f\u007f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, max);
  }
  function packName(value) { return cleanName(value, LIMITS.maxPackNameLength); }
  function stickerNameFromFile(name) {
    const base = String(name || 'Sticker').replace(/\.[a-z0-9]+$/i, '')
      .replace(/[-_]+/g, ' ');
    return cleanName(base, LIMITS.maxStickerNameLength) || 'Sticker';
  }

  function sniffImageType(bytes) {
    if (!bytes || bytes.length < 12) return null;
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e &&
        bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a &&
        bytes[6] === 0x1a && bytes[7] === 0x0a) return 'png';
    const ascii = (start, len) => String.fromCharCode(...bytes.slice(start, start + len));
    if (ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') return 'webp';
    const head = ascii(0, Math.min(bytes.length, 512)).trimStart().toLowerCase();
    if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) return 'svg';
    return null;
  }

  function validateUploadMeta(file) {
    const errors = [];
    if (!file) return ['No file selected'];
    if (!file.size) errors.push('File is empty');
    if (file.size > LIMITS.maxFileBytes) {
      errors.push(`File is ${(file.size / 1048576).toFixed(1)} MB; limit is 8 MB`);
    }
    const type = String(file.type || '').toLowerCase();
    const name = String(file.name || '').toLowerCase();
    const looksSupported = ['image/png', 'image/webp', 'image/svg+xml'].includes(type) ||
      /\.(png|webp|svg)$/.test(name);
    if (!looksSupported) errors.push('Only PNG, WebP or SVG stickers are supported');
    return errors;
  }

  function validateDimensions(width, height) {
    const errors = [];
    if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1) {
      errors.push('Image dimensions could not be read');
      return errors;
    }
    if (width > LIMITS.maxDimension || height > LIMITS.maxDimension) {
      errors.push(`Image is ${width}×${height}; each side must be ≤ ${LIMITS.maxDimension}px`);
    }
    if (width * height > LIMITS.maxPixels) {
      errors.push('Image has too many pixels (limit 16 megapixels)');
    }
    return errors;
  }

  function validateSvgText(text) {
    const errors = [];
    const lower = String(text || '').toLowerCase();
    if (/<script\b|<foreignobject\b|<iframe\b|<object\b|<embed\b/.test(lower)) {
      errors.push('SVG contains active or embedded content');
    }
    if (/\son[a-z]+\s*=/.test(lower)) errors.push('SVG contains event handlers');
    if (/(?:href|xlink:href|src)\s*=\s*["']\s*(?:https?:|data:|javascript:|\/\/)/.test(lower)) {
      errors.push('SVG references external or embedded resources');
    }
    if (/url\(\s*["']?\s*(?:https?:|data:|\/\/)/.test(lower)) {
      errors.push('SVG references external resources');
    }
    return errors;
  }

  function decodeBase64Head(base64, count = 16) {
    try {
      if (typeof Buffer !== 'undefined') {
        return new Uint8Array(Buffer.from(base64.slice(0, 64), 'base64')).slice(0, count);
      }
      const bin = atob(base64.slice(0, 64));
      return Uint8Array.from(bin.slice(0, count), (c) => c.charCodeAt(0));
    } catch { return new Uint8Array(); }
  }

  function isValidAssetData(data) {
    if (typeof data !== 'string' || data.length > LIMITS.maxAssetDataChars) return false;
    const match = /^data:image\/(png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(data);
    if (!match) return false;
    return sniffImageType(decodeBase64Head(match[2])) === match[1];
  }

  function assetDataBytes(data) {
    if (typeof data !== 'string') return 0;
    const comma = data.indexOf(',');
    if (comma < 0) return 0;
    const b64 = data.slice(comma + 1);
    return Math.floor(b64.length * 3 / 4);
  }

  async function sha256Hex(bytes) {
    if (root.crypto && root.crypto.subtle) {
      const digest = await root.crypto.subtle.digest('SHA-256', bytes);
      return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
    }
    // Node test/server fallback without making the browser bundle depend on it.
    try {
      const crypto = typeof require === 'function' ? require('crypto') : null;
      if (crypto) return crypto.createHash('sha256').update(Buffer.from(bytes)).digest('hex');
    } catch {}
    throw new Error('SHA-256 is unavailable in this browser');
  }

  function loadImage(blob) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Image could not be decoded')); };
      img.src = url;
    });
  }

  /**
   * Validate and rasterize one uploaded file. The full image is contained
   * (never cropped) on a transparent canvas at its original aspect ratio.
   */
  async function processImageFile(file) {
    const metaErrors = validateUploadMeta(file);
    if (metaErrors.length) throw new Error(metaErrors.join('; '));
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    const sniffed = sniffImageType(bytes);
    if (!sniffed) throw new Error('File content is not a PNG, WebP or SVG image');
    if (sniffed === 'svg') {
      const svgErrors = validateSvgText(new TextDecoder().decode(bytes));
      if (svgErrors.length) throw new Error(svgErrors.join('; '));
    }
    const mime = sniffed === 'svg' ? 'image/svg+xml' : `image/${sniffed}`;
    let imageBuffer = buffer;
    if (sniffed === 'svg') {
      let text = new TextDecoder().decode(bytes);
      if (!/<svg[^>]+\bwidth\s*=/.test(text)) {
        text = text.replace(/<svg\b/i, '<svg width="512" height="512"');
        imageBuffer = new TextEncoder().encode(text);
      }
    }
    const img = await loadImage(new Blob([imageBuffer], { type: mime }));
    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    const dimErrors = validateDimensions(width, height);
    if (dimErrors.length) throw new Error(dimErrors.join('; '));

    let maxSide = LIMITS.maxStoredDimension;
    let quality = 0.92;
    let dataUrl = '';
    let outW = width, outH = height;
    for (let attempt = 0; attempt < 8; attempt++) {
      const scale = Math.min(1, maxSide / Math.max(width, height));
      outW = Math.max(1, Math.round(width * scale));
      outH = Math.max(1, Math.round(height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = outW; canvas.height = outH;
      const ctx = canvas.getContext('2d');
      ctx.clearRect(0, 0, outW, outH);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, outW, outH);
      dataUrl = canvas.toDataURL('image/webp', quality);
      if (!dataUrl.startsWith('data:image/webp')) dataUrl = canvas.toDataURL('image/png');
      if (dataUrl.length <= LIMITS.maxAssetDataChars) break;
      if (quality > 0.62) quality -= 0.12;
      else maxSide = Math.floor(maxSide * 0.78);
    }
    if (!isValidAssetData(dataUrl)) {
      throw new Error('Sticker is still too large after resizing; try a simpler image');
    }
    const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
    const binary = atob(base64);
    const storedBytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    const hash = await sha256Hex(storedBytes);
    return {
      id: `custom-${hash.slice(0, 20)}`,
      name: stickerNameFromFile(file.name),
      assetData: dataUrl,
      assetHash: hash,
      width: outW,
      height: outH,
      aspect: outW / outH,
      bytes: storedBytes.length,
      sourceType: sniffed,
    };
  }

  /* ---------- local persistence (IndexedDB, localStorage fallback) ---------- */
  const DB_NAME = 'crdt-whiteboard-custom-packs';
  const STORE = 'packs';
  const LS_KEY = 'crdt-whiteboard:custom-packs:v1';
  function openDb() {
    return new Promise((resolve, reject) => {
      if (!root.indexedDB) return reject(new Error('IndexedDB unavailable'));
      const req = root.indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  async function idb(op, value) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, op === 'getAll' ? 'readonly' : 'readwrite');
      const store = tx.objectStore(STORE);
      const req = op === 'getAll' ? store.getAll() : op === 'put' ? store.put(value) : store.delete(value);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      tx.oncomplete = () => db.close();
    });
  }
  async function listCustomPacks() {
    try {
      const packs = await idb('getAll');
      return (packs || []).sort((a, b) => a.createdAt - b.createdAt);
    } catch {
      try { return JSON.parse(root.localStorage.getItem(LS_KEY) || '[]'); }
      catch { return []; }
    }
  }
  async function saveCustomPack(pack) {
    const clean = {
      id: String(pack.id),
      name: packName(pack.name) || 'My stickers',
      createdAt: pack.createdAt || Date.now(),
      updatedAt: Date.now(),
      // Private by default; there is no public/unreviewed sharing path.
      visibility: 'private',
      stickers: (pack.stickers || []).slice(0, LIMITS.maxStickersPerPack),
    };
    try { await idb('put', clean); }
    catch {
      const packs = await listCustomPacks();
      const next = packs.filter((p) => p.id !== clean.id).concat(clean);
      root.localStorage.setItem(LS_KEY, JSON.stringify(next));
    }
    return clean;
  }
  async function deleteCustomPack(id) {
    try { await idb('delete', id); }
    catch {
      const packs = (await listCustomPacks()).filter((p) => p.id !== id);
      root.localStorage.setItem(LS_KEY, JSON.stringify(packs));
    }
  }

  const api = {
    LIMITS, cleanName, packName, stickerNameFromFile, sniffImageType,
    validateUploadMeta, validateDimensions, validateSvgText,
    isValidAssetData, assetDataBytes, sha256Hex, processImageFile,
    listCustomPacks, saveCustomPack, deleteCustomPack,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.CustomStickers = api;
})(typeof window !== 'undefined' ? window : globalThis);

// Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
// SPDX-License-Identifier: Apache-2.0

import JSZip from 'jszip';

import { DEFAULT_ARFZ_LIMITS } from './constants.js';
import { parseArfDocument } from './document.js';
import { ArfzError } from './errors.js';

const ARCHIVE_TOKEN = Symbol('webARF archive');

async function toBytes(input) {
  if (input instanceof Uint8Array) return input.slice();
  if (input instanceof ArrayBuffer) return new Uint8Array(input.slice(0));
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength).slice();
  }
  if (typeof Blob !== 'undefined' && input instanceof Blob) {
    return new Uint8Array(await input.arrayBuffer());
  }
  throw new TypeError('ARFZ input must be a Blob, ArrayBuffer, or typed-array view');
}

function normalizeLimits(input = {}) {
  const limits = {
    ...DEFAULT_ARFZ_LIMITS,
    ...input,
  };
  for (const [name, value] of Object.entries(limits)) {
    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new TypeError(`ARFZ ${name} must be a positive safe integer`);
    }
  }
  return limits;
}

function entrySize(entry) {
  const size = Number(entry?._data?.uncompressedSize);
  if (!Number.isSafeInteger(size) || size < 0) {
    throw new ArfzError(`ZIP entry has no trustworthy uncompressed size: ${entry?.name || '<unknown>'}`);
  }
  return size;
}

async function sha256Hex(bytes) {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new ArfzError('Web Crypto SHA-256 support is required');
  const digest = await subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function isSafeArfzPath(value) {
  const raw = String(value ?? '');
  if (!raw || raw.startsWith('/') || /^[A-Za-z]:/.test(raw) || raw.includes('\\') || raw.includes('\0')) {
    return false;
  }
  const withoutDirectorySuffix = raw.endsWith('/') ? raw.slice(0, -1) : raw;
  if (!withoutDirectorySuffix) return false;
  return withoutDirectorySuffix.split('/').every((part) => part !== '' && part !== '.' && part !== '..');
}

function validateEntries(zip, names, limits) {
  if (names.length > limits.maxFileCount) {
    throw new ArfzError(`ARFZ contains ${names.length} entries; limit is ${limits.maxFileCount}`);
  }
  let uncompressedBytes = 0;
  for (const name of names) {
    if (!isSafeArfzPath(name)) throw new ArfzError(`Unsafe ARFZ entry path: ${name}`);
    const entry = zip.files[name];
    if (!entry) throw new ArfzError(`ARFZ entry metadata is missing: ${name}`);
    const originalName = entry.unsafeOriginalName || name;
    if (!isSafeArfzPath(originalName)) throw new ArfzError(`Unsafe original ARFZ entry path: ${originalName}`);
    if (entry.dir) continue;
    const size = entrySize(entry);
    if (size > limits.maxEntryBytes) {
      throw new ArfzError(`ARFZ entry ${name} exceeds ${limits.maxEntryBytes} bytes`);
    }
    if (uncompressedBytes > limits.maxUncompressedBytes - size) {
      throw new ArfzError(`ARFZ expands beyond ${limits.maxUncompressedBytes} bytes`);
    }
    uncompressedBytes += size;
  }
  return { fileCount: names.length, uncompressedBytes };
}

function validateDocumentResources(document, zip) {
  for (const item of document.data) {
    if (!isSafeArfzPath(item.uri)) {
      throw new ArfzError(`Data item ${item.id} URI must be a safe relative ARFZ path: ${item.uri}`);
    }
    const entry = zip.file(item.uri);
    if (!entry || entry.dir) {
      throw new ArfzError(`Data item ${item.id} is not included in the ARFZ container: ${item.uri}`);
    }
    const size = entrySize(entry);
    const offset = item.offset ?? 0;
    const byteLength = item.byteLength ?? (size - offset);
    if (offset < 0 || byteLength < 0 || offset > size || byteLength > size - offset) {
      throw new ArfzError(`Data item ${item.id} range exceeds ${item.uri}`);
    }
  }
}

export async function loadArfz(input, options = {}) {
  const limits = normalizeLimits(options.limits);
  const bytes = await toBytes(input);
  if (bytes.byteLength > limits.maxCompressedBytes) {
    throw new ArfzError(`ARFZ exceeds ${limits.maxCompressedBytes} compressed bytes`);
  }
  const hash = await sha256Hex(bytes);
  let zip;
  try {
    zip = await JSZip.loadAsync(bytes, { createFolders: false });
  } catch (error) {
    throw new ArfzError('Invalid or unsupported ARFZ ZIP container', { cause: error });
  }
  const names = Object.keys(zip.files);
  const stats = validateEntries(zip, names, limits);
  const manifest = zip.file('arf.json');
  if (!manifest || manifest.dir) {
    throw new ArfzError('ARFZ must contain a root file named exactly arf.json');
  }
  if (entrySize(manifest) > limits.maxManifestBytes) {
    throw new ArfzError(`arf.json exceeds ${limits.maxManifestBytes} bytes`);
  }

  const manifestBytes = await manifest.async('uint8array');
  if (manifestBytes.byteLength > limits.maxManifestBytes) {
    throw new ArfzError(`arf.json exceeds ${limits.maxManifestBytes} bytes after extraction`);
  }
  let manifestText;
  try {
    manifestText = new TextDecoder('utf-8', { fatal: true }).decode(manifestBytes);
  } catch (error) {
    throw new ArfzError('arf.json must be valid UTF-8', { cause: error });
  }
  const document = parseArfDocument(manifestText);
  validateDocumentResources(document, zip);
  return new ArfzArchive({
    zip,
    document,
    hash,
    limits,
    names,
    stats: { ...stats, compressedBytes: bytes.byteLength },
  }, ARCHIVE_TOKEN);
}

export class ArfzArchive {
  #zip;
  #limits;
  #closed = false;

  constructor(state, token) {
    if (token !== ARCHIVE_TOKEN) throw new TypeError('Use loadArfz() to create an ArfzArchive');
    this.#zip = state.zip;
    this.#limits = state.limits;
    this.document = state.document;
    this.sha256 = state.hash;
    this.entries = Object.freeze([...state.names]);
    this.stats = Object.freeze({ ...state.stats });
    Object.freeze(this);
  }

  get closed() {
    return this.#closed;
  }

  #assertOpen() {
    if (this.#closed || !this.#zip) throw new ArfzError('ARFZ archive is closed');
  }

  has(path) {
    this.#assertOpen();
    const normalized = String(path ?? '');
    return isSafeArfzPath(normalized) && Boolean(this.#zip.file(normalized));
  }

  async read(path) {
    this.#assertOpen();
    const normalized = String(path ?? '');
    if (!isSafeArfzPath(normalized)) throw new ArfzError(`Unsafe ARFZ path: ${normalized}`);
    const entry = this.#zip.file(normalized);
    if (!entry || entry.dir) throw new ArfzError(`ARFZ entry not found: ${normalized}`);
    if (entrySize(entry) > this.#limits.maxEntryBytes) {
      throw new ArfzError(`ARFZ entry ${normalized} exceeds the extraction limit`);
    }
    const bytes = await entry.async('uint8array');
    if (bytes.byteLength > this.#limits.maxEntryBytes) {
      throw new ArfzError(`Extracted ARFZ entry ${normalized} exceeds the extraction limit`);
    }
    return bytes;
  }

  async readText(path) {
    const bytes = await this.read(path);
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch (error) {
      throw new ArfzError(`ARFZ entry is not valid UTF-8: ${path}`, { cause: error });
    }
  }

  async readData(id) {
    this.#assertOpen();
    const item = this.document.getData(id);
    if (!item) throw new ArfzError(`ARF data item not found: ${id}`);
    const bytes = await this.read(item.uri);
    const offset = item.offset ?? 0;
    const byteLength = item.byteLength ?? (bytes.byteLength - offset);
    if (offset < 0 || byteLength < 0 || offset > bytes.byteLength || byteLength > bytes.byteLength - offset) {
      throw new ArfzError(`Data item ${id} range exceeds ${item.uri}`);
    }
    return bytes.slice(offset, offset + byteLength);
  }

  close() {
    this.#zip = null;
    this.#closed = true;
  }
}

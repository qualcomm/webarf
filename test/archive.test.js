// Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
// SPDX-License-Identifier: Apache-2.0

import assert from 'node:assert/strict';
import test from 'node:test';
import JSZip from 'jszip';

import { ArfzError, loadArfz } from '../src/index.js';
import { createManifest, referencedFiles } from './fixtures.js';

async function buildArchive(manifest, options = {}) {
  const zip = new JSZip();
  zip.file(options.manifestPath || 'arf.json', JSON.stringify(manifest));
  if (options.resources !== false) {
    for (const [path, bytes] of referencedFiles(manifest)) zip.file(path, bytes);
  }
  if (options.traversal) zip.file('../escape.bin', Uint8Array.of(1));
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

test('loads a self-contained ARFZ, hashes the whole archive, and slices Data ranges', async () => {
  const bytes = await buildArchive(createManifest());
  const archive = await loadArfz(bytes);
  assert.equal(archive.sha256.length, 64);
  assert.equal(archive.document.identity.id, 'avatar-1');
  assert.deepEqual(Array.from(await archive.readData(1)), [2, 3]);
  assert.equal(archive.stats.compressedBytes, bytes.byteLength);
  assert.ok(archive.has('avatar.bin'));
  archive.close();
  assert.equal(archive.closed, true);
  await assert.rejects(archive.read('avatar.bin'), /closed/);
});

test('requires the specification-defined root arf.json and every referenced resource', async () => {
  const manifest = createManifest();
  await assert.rejects(
    loadArfz(await buildArchive(manifest, { manifestPath: 'nested/arf.json' })),
    /root file named exactly arf.json/,
  );
  await assert.rejects(
    loadArfz(await buildArchive(manifest, { resources: false })),
    /is not included/,
  );
});

test('rejects unsafe original ZIP paths and configured archive limits', async () => {
  const manifest = createManifest();
  await assert.rejects(loadArfz(await buildArchive(manifest, { traversal: true })), ArfzError);
  const bytes = await buildArchive(manifest);
  await assert.rejects(loadArfz(bytes, { limits: { maxCompressedBytes: 10 } }), /compressed bytes/);
});

// Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
// SPDX-License-Identifier: Apache-2.0

import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';

test('public source has no viewer, Three.js, retargeting, IK, or FK imports', async () => {
  const sourceUrls = [
    new URL('../src/', import.meta.url),
    new URL('../examples/', import.meta.url),
  ];
  const groups = await Promise.all(sourceUrls.map(async (sourceUrl) => {
    const files = (await readdir(sourceUrl)).filter((name) => name.endsWith('.js'));
    return Promise.all(files.map((name) => readFile(new URL(name, sourceUrl), 'utf8')));
  }));
  const source = groups.flat().join('\n');
  for (const forbidden of [
    "from 'three'",
    '/site/',
    'retargeting/',
    'ik_solver',
    'two_bone',
    'world_transfer',
  ]) assert.equal(source.includes(forbidden), false, `source must not include ${forbidden}`);
});

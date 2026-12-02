// Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
// SPDX-License-Identifier: Apache-2.0

export class WebArfError extends Error {
  constructor(message, options = {}) {
    super(message, options);
    this.name = new.target.name;
  }
}

export class ArfValidationError extends WebArfError {
  constructor(errors, message = 'ARF document does not conform to the supported specification profile') {
    super(message);
    this.errors = Array.isArray(errors) ? errors : [];
  }
}

export class ArfzError extends WebArfError {}

export class AauError extends WebArfError {
  constructor(message, offset = undefined, options = {}) {
    super(message, options);
    this.offset = offset;
  }
}

export class TensorError extends WebArfError {}

# webARF

webARF is a renderer-independent JavaScript library for reading and validating Avatar Representation Format (ARF) 1.0 data. It provides strict ARF document validation, safe ZIP-based `.arfz` loading, Animation Acquisition Unit (AAU) decoding, Annex E tensor readers, and integration hooks for animation math owned by the application.

The package intentionally contains no viewer code and no implementation of forward kinematics (FK), inverse kinematics (IK), or linear blend skinning (LBS).

## Scope

webARF includes:

- canonical ARF 1.0 JSON document parsing and semantic reference validation;
- ZIP-based `.arfz` archive loading with exact `arf.json` discovery and resource checks;
- strict AAU decoding for CONFIG, BLENDSHAPE, JOINT, LANDMARK, and TEXTURE units;
- incremental AAU decoding across arbitrary transport chunk boundaries;
- dense and sparse Annex E tensor readers;
- typed hooks through which an application can supply FK, IK, LBS, and renderer adapters;
- a renderer-neutral CPU blendshape animation example built on those hooks;
- TypeScript declarations, bounded-input defaults, and format-level error classes.

The core entry point does not include Three.js, a renderer, a scene graph, glTF interpretation, retargeting profiles, animation solvers, skeletal mesh deformation, WebSocket management, network fetching, DRM, decompression signalled by `Data.compression`, or an ISOBMFF container reader. The optional blendshape example implements only the specification's CPU blendshape equation and still delegates rendering to its caller.

## Supported conformance profile

webARF targets the ARF 1.0 specification snapshot represented by this repository. It deliberately rejects compatibility aliases and legacy viewer encodings.

| Area | Enforced behavior |
| --- | --- |
| ARF document | RFC 8259-compatible JSON; required `preamble`, `identity`, `structure`, `components`, and `data`; signature `ARF`; version `1.0`; normative field types, required fields, enums, and fixed vector lengths |
| Document semantics | Unique identifiers, valid component/data references, matching skin base meshes, valid node relationships, and an acyclic node hierarchy |
| ARFZ | ZIP-based container only; root entry named exactly `arf.json`; safe relative resource paths; every `Data.uri` present; byte ranges contained by their entries |
| AAU | Big-endian envelope and payload fields; unit types 0 through 4; zero reserved bits; exact declared payload consumption; CONFIG-backed timing |
| JOINT velocity | Three `float32` values per signalled joint |
| LANDMARK velocity | Two or three `float32` values matching the coordinate dimensionality |
| Annex E tensors | Dense and sparse row-major tensors, little-endian numeric fields, glTF component type identifiers, bounded dimensions/elements, and exact payload consumption |

Additional JSON properties remain possible where the ARF schema permits extensions, but their values must still be valid JSON. No aliases are synthesized and no missing values are defaulted into a document.

`loadArfz()` accepts ZIP data that JSZip can decode and then applies the ARFZ-specific rules above. It is not a formal certification tool for every low-level requirement of ISO/IEC 21320-1, and this README is not a substitute for the normative ARF specification.

## Requirements and installation

- Node.js 20 or newer, or a modern browser with ES modules, `TextDecoder`, typed arrays, and Web Crypto SHA-256.
- A bundler or import map when importing the package directly in a browser, because `jszip` is a package dependency.

For development in this repository:

```bash
cd oss
npm ci
```

From another local project:

```bash
npm install /path/to/webarf/oss
```

After the package is licensed and published, consumers will be able to install it as `webarf`. The npm identifier is lowercase; the project name is styled webARF.

All APIs are named exports:

```js
import { loadArfz, parseAauBuffer, parseArfDocument } from 'webarf';
```

## Load an ARFZ archive

The caller owns file selection or network transport. webARF accepts the resulting bytes.

```js
import { ARFZ_MIME_TYPE, loadArfz } from 'webarf';

const response = await fetch('/avatars/alex.arfz');
if (!response.ok) throw new Error(`ARFZ request failed: ${response.status}`);

const contentType = response.headers.get('content-type')?.split(';', 1)[0];
if (contentType && contentType !== ARFZ_MIME_TYPE) {
  throw new Error(`Unexpected media type: ${contentType}`);
}

const archive = await loadArfz(await response.arrayBuffer());
try {
  console.log(archive.document.identity);
  console.log(archive.sha256, archive.stats);

  const mesh = archive.document.getComponent('meshes', 10);
  const firstResource = mesh ? await archive.readData(mesh.data[0]) : null;
  // Pass firstResource to an application-owned glTF or mesh adapter.
} finally {
  archive.close();
}
```

`readData(id)` applies the `Data.offset` and `Data.byteLength` range. `read(path)` and `readText(path)` access exact safe archive paths.

## Validate a standalone ARF document

```js
import { ArfValidationError, parseArfDocument, validateArfDocument } from 'webarf';

const result = validateArfDocument(jsonText);
if (!result.valid) {
  for (const issue of result.errors) {
    console.error(issue.instancePath || '/', issue.keyword, issue.message);
  }
}

try {
  const document = parseArfDocument(jsonText);
  console.log(document.getData(7));
} catch (error) {
  if (error instanceof ArfValidationError) console.error(error.errors);
  else throw error;
}
```

Parsed documents are cloned and deeply frozen. Component lookups accept only the specification-defined collections.

## Decode AAU data

For a complete standalone stream:

```js
import { parseAauBuffer } from 'webarf';

const { frames, config, duration } = parseAauBuffer(aauBytes);
```

For transport chunks that can split either a header or payload:

```js
import { AauStreamDecoder } from 'webarf';

const decoder = new AauStreamDecoder();

function receiveChunk(arrayBuffer) {
  for (const frame of decoder.push(arrayBuffer)) {
    consumeDecodedFrame(frame);
  }
}

function endStream() {
  decoder.finish();
}
```

A standalone stream must contain a CONFIG unit before sample units. If configuration was carried out of band by a specification-defined transport, pass it explicitly:

```js
const decoder = new AauStreamDecoder({
  initialConfig: { profile: 'urn:example:animation-profile', timescale: 1000 },
});
```

The decoder does not scan past malformed data, consume legacy inter-unit padding, or reinterpret WebSocket messages as unit boundaries. After a streaming error, call `reset()` before reusing the decoder.

## Blendshape animation example

The optional `webarf/examples/blendshape-animation` module demonstrates a complete `onBlendshape` implementation without adding renderer behavior to the core library. It evaluates the ARF equation `v_out = v_0 + sum(weight_i * (v_i - v_0))` on decoded position arrays.

```js
import { parseAauBuffer } from 'webarf';
import {
  createBlendshapeAnimationPipeline,
} from 'webarf/examples/blendshape-animation';

const pipeline = createBlendshapeAnimationPipeline({
  sets: new Map([
    [40, {
      // Flat xyz arrays decoded by the application from the referenced meshes.
      basePositions,
      targets: new Map([
        [1, smilePositions],
        [2, blinkLeftPositions],
      ]),
    }],
  ]),

  onUpdate({ positions, context }) {
    context.renderer.uploadPositions(positions);
  },
});

const { frames } = parseAauBuffer(aauBytes);
for (const frame of frames) {
  await pipeline.dispatch(frame, { renderer });
}
```

`basePositions` and every target must be `Float32Array` values containing absolute xyz vertex positions with identical topology. The example allocates a new output for each BLENDSHAPE frame and never mutates the base or target arrays. Shape targets are keyed by `ShapeKey.id`, while sets are keyed by `BlendshapeSet.id`; missing IDs and topology mismatches are rejected.

For direct evaluation without a pipeline, import `evaluateBlendshape()` from the same example module. Confidence values are preserved in the decoded sample but do not alter the normative blendshape equation.

## Integrate FK, IK, and LBS

`AnimationPipeline` is an orchestration boundary, not an animation implementation. With no hooks, a JOINT frame passes through unchanged and reports `handled: false`.

```js
import { createAnimationPipeline } from 'webarf';

const pipeline = createAnimationPipeline({
  joint: {
    decodeJointPose({ pose, context }) {
      return context.rig.decodeArfMatrices(pose);
    },

    forwardKinematics({ pose, context }) {
      return context.kinematics.forward(pose);
    },

    inverseKinematics({ pose, context }) {
      return context.kinematics.solveConstraints(pose, context.targets);
    },

    linearBlendSkinning({ pose, context }) {
      return context.skinning.deform(context.mesh, pose);
    },
  },

  onJoint({ pose, skinningResult, executedStages }) {
    // Upload application-owned results to an application-owned renderer.
    console.log(pose, skinningResult, executedStages);
  },
});

await pipeline.dispatch(jointFrame, {
  rig,
  kinematics,
  targets,
  skinning,
  mesh,
});
```

Joint hooks run in this deterministic order:

1. `decodeJointPose`
2. `forwardKinematics`
3. `inverseKinematics`
4. `linearBlendSkinning`
5. `onJoint`

The first three stage hooks may return a replacement pose. The LBS hook returns a separate `skinningResult`. A hook may be synchronous or asynchronous. webARF never supplies an implicit solver, matrix convention conversion, rest-pose correction, or deformation fallback.

Non-joint frames can be routed through `onConfig`, `onBlendshape`, `onLandmark`, and `onTexture`. `onFrame` observes every decoded frame.

## Read Annex E tensors

```js
import {
  DENSE_TENSOR_MIME_TYPE,
  SPARSE_TENSOR_MIME_TYPE,
  parseDenseTensor,
  parseSparseTensor,
  tensorToFloat32,
} from 'webarf';

const item = archive.document.getData(dataId);
const bytes = await archive.readData(dataId);
const tensor = item.type === DENSE_TENSOR_MIME_TYPE
  ? parseDenseTensor(bytes)
  : item.type === SPARSE_TENSOR_MIME_TYPE
    ? parseSparseTensor(bytes)
    : null;

const denseValues = tensor ? tensorToFloat32(tensor, { normalized: true }) : null;
```

Sparse tensors remain sparse until `tensorToFloat32()` is called. Duplicate, negative, and out-of-range sparse indices are rejected.

## Public API

| Module area | Exports |
| --- | --- |
| Documents | `validateArfDocument`, `parseArfDocument`, `ArfDocument` |
| Archives | `loadArfz`, `ArfzArchive`, `isSafeArfzPath` |
| AAU | `decodeAauUnit`, `parseAauBuffer`, `AauStreamDecoder` |
| Tensors | `parseDenseTensor`, `parseSparseTensor`, `tensorToFloat32` |
| Animation integration | `createAnimationPipeline`, `AnimationPipeline`, `JOINT_ANIMATION_STAGES` |
| Blendshape example | `webarf/examples/blendshape-animation`: `createBlendshapeAnimationPipeline`, `evaluateBlendshape` |
| Constants | ARF signature/version, media types, AAU type maps, and default limits |
| Errors | `WebArfError`, `ArfValidationError`, `ArfzError`, `AauError`, `TensorError` |

See `src/index.d.ts` for the complete type surface.

## Default safety limits

| Input | Default limit |
| --- | ---: |
| Compressed ARFZ | 256 MiB |
| Declared uncompressed ARFZ total | 512 MiB |
| One ARFZ entry | 128 MiB |
| `arf.json` | 4 MiB |
| ZIP entries | 4,096 |
| Buffered AAU input | 64 MiB |
| CONFIG AAU payload | 1 KiB |
| Other defined AAU payload | 20 KiB each |
| Tensor dimensions | 32 |
| Tensor elements | 134,217,728 |

Limits can be lowered or raised explicitly. Limit values themselves must be positive safe integers. These checks reduce path-traversal and resource-exhaustion risk, but callers should still process untrusted media in an appropriately isolated environment.

## Development

```bash
npm ci
npm test
npm run check
npm run typecheck
npm run pack:check
```

The tests cover all five AAU unit types, arbitrary stream fragmentation, reserved fields, specification-sized velocity vectors, ARF document semantics, archive paths and resources, dense/sparse tensors, the CPU blendshape example, hook ordering, the absence of bundled skeletal animation solvers, and the published TypeScript surface.

```text
oss/
├── examples/            Optional renderer-neutral animation examples
├── src/                 Public ESM source and TypeScript declarations
├── test/                Runtime, isolation, and public-type tests
├── package.json         Isolated package manifest
├── package-lock.json    Reproducible dependency graph
└── README.md            Library documentation
```

## Contributing

Contributions are welcome! Please:

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/amazing-feature`)
3. Commit your changes (`git commit -m 'Add amazing feature'`)
4. Push to the branch (`git push origin feature/amazing-feature`)
5. Open a Pull Request

### Contribution Licenses

All contributions to this project are licensed under the [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0). By submitting a pull request or otherwise contributing to this repository, you agree that your contributions will be licensed under the same license.

## License

This project is licensed under the [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0).
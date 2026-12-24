# contracts: schemas, types and checks

The shared contract between Claude's output, the server and the extension. Every JSON document a model generates (concept map, learning path, quiz, lessons, study guide, program draft, project brief and review, and more) and the extension's capture payload is defined once in `schemas/` at the repo root. This package turns those schemas into validators and TypeScript types, and adds the checks a schema cannot express.

## Why

A model can return JSON that matches the schema and is still wrong: a concept that cites a chunk it was never shown, a prerequisite cycle, a quiz that skips a concept. Loopwise validates in two layers, and on failure sends the error lines back to the model for one retry. Keeping both layers in one package means the server, the worker and the extension all agree on what "valid" means.

## How it works

- **Schema validation.** `validate(schemaId, data)` runs Ajv (JSON Schema 2020-12) against the schema registered under that id (for example `"concept-map"` for `schemas/concept-map.schema.json`) and returns `{ ok, data }` or `{ ok: false, errors }` with readable error lines. `src/schemas.ts` is the only file that imports the schema files.
- **Semantic checks.** `checkConceptMap`, `checkLearningPath`, `checkQuiz`, `checkStudyGuide`, `checkLessons`, `checkAssessmentCoverage`, `checkCodeChallenges`, `checkPredictOutputs`, `checkProgramDraft`, `checkCourseRedraft`, `checkProgramReplan`, `checkProjectBrief` and `checkProjectReview` check ids, anchors, coverage, limits and cross-references against the context the model was given.
- **Types.** `src/types.ts` is generated from `schemas/`; do not edit it by hand.
- **Extension-safe entry points.** Chrome MV3 forbids `eval`, so Ajv cannot run in the extension. `contracts/capture` exposes a precompiled validator (`src/generated/`). `contracts/program-draft` and `contracts/project` are the client-safe subpaths the web UI imports.

The package is consumed as TypeScript source (no build step). Keep `.js` extensions on Ajv deep imports (`ajv/dist/2020.js`), which Turbopack needs.

## Use

```ts
import { validate, checkConceptMap } from "contracts";

const result = validate("concept-map", json);
if (!result.ok) console.log(result.errors);
```

```bash
pnpm --filter contracts test             # unit tests
pnpm --filter contracts typecheck
pnpm --filter contracts schemas:types    # regenerate src/types.ts after editing schemas/
pnpm --filter contracts schemas:capture  # regenerate the precompiled capture validator
```

After changing a schema, also update the prompts that produce it (`prompts/`) and [docs/PROMPTS.md](../../docs/PROMPTS.md).

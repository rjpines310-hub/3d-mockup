# LoomCAD — Architecture

Browser-based 3D apparel design and garment-engineering platform. This document covers the project
structure, the database, the 3D/UV strategy, the real-time interaction model, the Milestone 1 plan,
key decisions, and an honest implemented / not-implemented ledger.

---

## 1. Project structure (npm workspaces monorepo)

```
apps/
  web/        React 19 + Vite + Tailwind 4 + R3F studio, dashboard, projects, libraries
  api/        Express 5 REST API (zod-validated), JWT cookie auth, RBAC, uploads, audit log
  workers/    BullMQ workers (skeleton: queues + job lifecycle; processors are stubs)
packages/
  shared-types/       Domain types + DTOs + role→permission matrix (single source of truth)
  geometry-engine/    Math: superellipse cross-sections, grids, normals, sweeps, polygons
  measurement-engine/ Measurement schemas, grading, size charts, validation, dependencies, fit
  pattern-engine/     2D pattern pieces (outline, seam allowance, notches, grain), sewing relations
  garment-engine/     Pattern → 3D mesh builders, UV atlas, print zones, garment template catalogue
  material-engine/    Fabric library, visual/physical properties, procedural height/normal fields
  design-engine/      Layers, transforms, hit-testing, handles, resize/rotate math, atlas baking
  database/           Prisma schema, client singleton, embedded-Postgres launcher, seed
scripts/
  e2e-studio.mjs      22-check browser test of the 3D interaction acceptance criteria
  e2e-project.mjs     11-check browser test of register → project → upload → save → reload
```

Packages are consumed **as TypeScript source** (`main: ./src/index.ts`); Vite, tsx and Vitest compile
them on the fly, so there is no build step between packages. The engines are pure TypeScript (no DOM,
no three.js) and run unchanged in the browser, the API (seed / validation), workers and tests.

Dependency direction: `shared-types ← geometry ← measurement ← pattern ← garment`, and
`design-engine` depends on `shared-types` + `geometry`. Apps depend on packages, never the reverse.

## 2. Database architecture (PostgreSQL via Prisma)

Schema: [packages/database/prisma/schema.prisma](../packages/database/prisma/schema.prisma).

| Area | Models |
|---|---|
| Identity & tenancy | `User`, `Organization`, `OrganizationMembership` (`OrgRole`: OWNER/ADMIN/DESIGNER/VIEWER), `Role`, `Permission`, `RolePermission`, `AuditLog` |
| Garment catalogue | `GarmentCategory`, `GarmentTemplate`, `MeasurementDefinition`, `SizeChart`, `SizeGradingRule`, `PrintZone` |
| Projects | `Project` (current `document` JSON + `thumbnailKey`), `ProjectVersion` (immutable snapshots), `Garment`, `MeasurementProfile` |
| Patterns | `PatternPiece`, `PatternPoint`, `PatternEdge`, `SewingRelationship` |
| Materials & art | `Fabric`, `FabricProperties`, `ArtworkAsset` (object-storage key, sniffed MIME, dimensions), `DesignLayer` |
| Bodies | `Avatar`, `BodyMeasurements` |
| Jobs & outputs | `SimulationJob`, `SimulationResult`, `TechnicalPack`, `BillOfMaterials`, `ExportJob` (`JobStatus`) |

**Design document.** The editable state of a project is a versioned `DesignDocument` JSON
(`schemaVersion: 1`) — template, fit, size, measurement overrides, fabric + overrides, colour, layers
and asset references. It is validated with zod on every write, stored on `Project.document`, and copied
into `ProjectVersion` on snapshot. Normalised tables (`DesignLayer`, `PatternPiece`, …) exist for
reporting / tech packs / server-side generation; in Milestone 1 the JSON document is authoritative and
those tables are not yet written by the app (see §7).

**Seed** (`npm run db:seed`) loads reference data directly from the engines so code and DB never drift:
42 garment templates, 15 fabrics, 86 measurement definitions, 24 size charts, 7 print zones, permissions.

## 3. 3D and UV strategy

### Pattern-driven construction (not a scaled generic mesh)
`buildTshirt(measurements)` in `garment-engine` builds geometry *from the pattern*:

1. `pattern-engine` computes the front, back and sleeve shapes from measurements (neck ellipse,
   shoulder slope, armhole curve, chest/waist/hem widths, sleeve cap with a cosine crown, taper).
2. Body panels are wrapped around a **superellipse cross-section** (aspect 0.58, exponent 2.35) using an
   **arc-length mapping**: pattern x (cm) → arc distance along the section. This is near-isometric, so
   1 cm on the pattern is ~1 cm on the 3D surface (asserted by unit tests).
3. The over-shoulder seam is a rounded transition between front and back; the side seams close
   exactly (front and back share boundary vertices; tested).
4. Sleeves are **lofted from the actual armhole loop** (sampled from the front/back armhole edges) to the
   cuff circle, along an axis dropped 42°, with a cap bulge. The right sleeve is a mirror with flipped
   winding.
5. Rib trims (neck band, hem, cuffs) are swept tubes along the real edge loops.
6. Procedural drape folds below the chest fade to zero near side seams (no cracks).

Changing any measurement or size regenerates the whole garment — chest, length, sleeve, neck all
respond (tested). Each future garment gets its own builder (`hasBuilder(templateId)`); the catalogue
marks non-T-shirt templates `planned` and the API refuses to create projects for them.

### UV = the pattern
UVs are **pattern coordinates laid out in a single atlas** (`AtlasIsland` per panel, uniform cm scale,
`sizeCm` square). Consequences:

- Artwork transforms are stored in **panel-local cm** (`x` from centre line, `y` down from HPS / cap top),
  i.e. physical print coordinates usable for production, not screen or UV numbers.
- `uvToPanelPoint` / `panelPointToUv` convert between a raycast UV hit and panel cm.
- Print is undistorted on the fabric because the mapping is isometric; artwork is clipped to its island,
  so it never bleeds across seams onto another panel.
- Artwork is part of the surface shading, so it stays attached when the garment rotates or is rebuilt.

### Rendering
One merged indexed geometry for panels (outer `FrontSide` physical material + inner `BackSide`
material) and one for trims. The outer `MeshPhysicalMaterial` is patched via `onBeforeCompile`
([garmentMaterial.ts](../apps/web/src/studio/garmentMaterial.ts)); per fragment, bottom → top:

1. garment base colour (uniform — colour changes cost nothing),
2. `map` = bake of all layers **below** the active layer (2048² canvas),
3. the **active layer evaluated analytically** from uniforms (centre, size, rotation, island clip,
   opacity, technique) sampling its own texture,
4. `uAbove` = bake of layers above the active one,
5. print-zone highlight, selection outline, corner handles and rotation knob drawn with `fwidth`
   screen-space line widths.

Technique (screen print, DTG, embroidery, vinyl, sublimation, puff) modulates ink roughness/coverage in
`lcApplyInk`; embroidery also gets stripes in the bake. Fabric normal/alpha maps are procedural height
fields from `material-engine` (jersey, rib, piqué, fleece, mesh, denim twill, …).

## 4. Real-time interaction strategy

Goal: every manipulation feels immediate with no texture re-upload per pointer move.

- **Raycast → UV → panel cm.** `bridge.raycast(clientX, clientY)` hits the outer mesh; the UV is mapped to
  `{panelId, x, y}` and the containing print zone. Pointer moves are coalesced to one per animation frame.
- **Drag from library (preview).** `startLibraryDrag` tracks the pointer on `window`; each frame writes a
  transient `drag` state; `GarmentModel` turns it into a preview layer pushed **only as uniforms**. Moving
  from the chest onto a sleeve just changes the island uniform — the preview follows across UV islands.
  Green outline = printable zone, red = outside. Release commits the layer; click-to-place also works.
- **Manipulation.** `onPointerDownCapture` hit-tests the selected layer's handles first (in the layer's
  local frame, handle sizes derived from on-screen `cmPerPixel`), then layer bodies. If artwork is hit, the
  camera controls are disabled for that gesture, so dragging moves the print instead of orbiting.
  Move/resize (anchored opposite corner, aspect lock, Shift toggles) and rotate (Shift snaps 15°) update
  only uniforms for the active layer.
- **Bakes are signature-gated.** The below/above canvases re-bake only when the non-active layers, their
  assets, or text change — never during a drag of the active layer.
- **State & history.** Zustand store with commit history; continuous gestures use transactions
  (`beginTx → updateTx → endTx`) producing one undo step; property-panel scrubs merge via `mergeKey`
  within 900 ms. The properties panel and 3D view read the same store, so they stay in sync both ways.
- **Persistence.** Project mode saves the document via `PATCH /api/projects/:id` (Ctrl+S) and uploads a
  rendered thumbnail; artwork uploads go to object storage through the API. Local studio mode keeps
  assets as blob URLs and does not persist.

Planned real-time collaboration (not implemented): Socket.IO rooms per project broadcasting document
ops, with the API as the ordering authority and Redis adapter for multi-instance fan-out.

## 5. API surface (Express 5, all inputs zod-validated)

| Route | Notes |
|---|---|
| `POST /api/auth/register` `login` `logout`, `GET /api/auth/me`, `GET /api/auth/session` | JWT in httpOnly SameSite cookie (or Bearer); bcrypt; generic login error; `session` returns `null` when signed out |
| `GET/POST /api/organizations`, `PATCH /api/organizations/:id` | create/rename, audit-logged |
| `/api/organizations/:id/members` (GET/POST/PATCH/DELETE) | RBAC; last-owner protection |
| `GET /api/organizations/:id/audit` | audit log |
| `GET/POST /api/organizations/:id/projects` | search/status filter; rejects `planned` templates |
| `GET/PATCH/DELETE /api/projects/:id` | document validated against the DesignDocument schema |
| `/api/projects/:id/versions` (+ `/:vid/restore`) | immutable snapshots |
| `PUT/GET /api/projects/:id/thumbnail` | PNG only |
| `POST /api/projects/:id/assets`, `GET /api/assets/:id/file` | MIME allow-list + magic-byte sniff, 15 MB cap; SVG served with `sandbox` CSP + `nosniff` |
| `GET /api/library/garment-templates` `fabrics` `size-chart` | reference data |
| `GET /api/health` | DB reachability |

Permissions come from `ROLE_PERMISSIONS` in `shared-types` (shared by API checks and UI affordances).
Storage is behind a `StorageDriver` interface (`LocalDiskStorage` today, path-traversal guarded).

## 6. Milestone 1 plan (and status)

| # | Item | Status |
|---|---|---|
| 1 | Monorepo, strict TS, shared types, Vitest | Done |
| 2 | PostgreSQL schema for all platform entities, seed from engines | Done |
| 3 | Auth (register/login/logout/session), JWT cookie, bcrypt | Done |
| 4 | Organisations, memberships, roles/permissions, audit log | Done |
| 5 | Dashboard, project list/create/rename/delete, versions, thumbnails | Done |
| 6 | Garment / fabric / measurement libraries (UI + API) | Done (T-shirt is the only buildable garment) |
| 7 | Parametric pattern-driven T-shirt with UV atlas and print zones | Done |
| 8 | Studio: upload, drag-preview across UV islands, place, move/resize/rotate, front/back, colour, fabric, measurements, size/fit, undo/redo, export PNG | Done |
| 9 | Unit tests for geometry/measurement/pattern/material/design + API integration tests | Done (63 tests) |
| 10 | Browser e2e of acceptance criteria | Done (22 + 11 checks) |
| 11 | Docker compose, workers skeleton, docs | Done (skeleton level) |

## 7. Architecture decisions (ADR summary)

1. **Pattern-first geometry.** Geometry is derived from 2D pattern pieces so print coordinates, seam
   lengths and future DXF/tech-pack output share one source of truth. Rejected: sculpted mesh + morphs.
2. **Pattern atlas as UV space.** Isometric, cm-scaled UVs make artwork placement physically meaningful
   and distortion-free; costs some atlas efficiency.
3. **Analytic active layer in the shader.** Interaction cost is a uniform update per frame regardless of
   artwork size; bakes only happen when other layers change.
4. **JSON design document as the authoring source of truth**, validated by zod, with normalised tables
   for downstream processes. Keeps the editor simple and versionable; normalised projections come later.
5. **Engines as framework-free TS packages** so the same code serves browser, API, workers and tests.
6. **Embedded PostgreSQL for zero-install dev** (port 15432) with docker-compose as the alternative.
7. **httpOnly cookie sessions** (no tokens in JS) plus Bearer support for non-browser clients.

## 8. Implemented vs. simulated vs. not implemented

**Implemented and tested:** everything in §6 rows 1–10.

**Simulated / approximated (honest caveats):**
- Drape is **procedural** (sinusoidal folds + rounded section), not a physics cloth simulation.
- Fabric "physical" properties (stretch, bending, weight) are stored, edited and validated but only
  visual properties affect rendering today.
- Technique rendering (embroidery, puff, vinyl…) is a shading approximation, not thread/relief geometry.
- Fit evaluation compares body vs. finished measurements numerically; there is no avatar.

**Not implemented yet:**
- Garments other than the T-shirt (41 templates catalogued as `planned`; projects can't be created for them).
- Pattern-editing studio (pattern pieces are viewable in the bottom panel with seam-length checks only),
  avatars, tech packs, BOM, server-side exports (PDF/DXF/GLB), cloth simulation.
- Redis/BullMQ in the request path, Socket.IO collaboration — workers exist as a skeleton whose processors
  fail jobs with an explicit "planned" message; nothing enqueues jobs yet.
- S3/MinIO storage driver (MinIO is provisioned in docker-compose; API uses local disk).
- Normalised `DesignLayer`/`PatternPiece` rows are not written; rate limiting, email verification,
  password reset, invitations by email, and Nginx config are not done.

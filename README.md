# LoomCAD

Browser-based 3D apparel design and garment engineering platform. Milestone 1 includes:

- accounts, organisations and roles
- projects with versions
- garment, fabric and measurement libraries
- a parametric, pattern-driven 3D T-shirt studio, where you drag artwork onto the fabric with a live UV-mapped preview, then move, resize and rotate it on the garment and export a mockup

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) covers the design, and it lists what is implemented, what is simulated and what is still missing.

## Requirements

- Node.js 20 or newer (tested with npm 11)
- Chrome or Edge (only needed for the e2e tests)
- No Docker needed. The embedded PostgreSQL 17 is downloaded as an npm package.

## Run

```bash
npm install
npm run db:start      # embedded PostgreSQL on localhost:15432 (keep running; data in .data/postgres)
npm run db:push       # create the schema (first run, or after schema changes)
npm run db:seed       # load garment templates, fabrics, measurements, size charts, print zones
npm run dev:api       # API on http://127.0.0.1:4000
npm run dev           # web app on http://127.0.0.1:5173
```

1. Open http://127.0.0.1:5173.
2. Create an account. This also creates an organisation.
3. Create a project to open the studio. To try the studio without signing in, use `/studio`; nothing is saved in that mode.

Using Docker instead of the embedded database:
1. Run `docker compose up -d`.
2. Use the same `DATABASE_URL` as below.

Port 15432 is used because the default PostgreSQL port was blocked on the development machine.

Configuration lives in `packages/database/.env`. Copy it from `.env.example`.

```
DATABASE_URL="postgresql://loomcad:loomcad@localhost:15432/loomcad?schema=public"
JWT_SECRET=...        # required when NODE_ENV=production
STORAGE_DIR=...       # optional, defaults to apps/api/storage
API_PORT=4000         # optional
```

## Test

```bash
npm test              # 63 unit + API integration tests (API tests are skipped if the DB is down)
npm run typecheck     # strict TypeScript across all packages and apps
npm run test:e2e      # browser tests; needs db + api + web running
```

The e2e scripts drive the installed Chrome with SwiftShader WebGL.
- `scripts/e2e-studio.mjs` runs 22 checks, including the acceptance test:
  - the preview follows the cursor from the chest onto the sleeve
  - artwork stays on the fabric while orbiting
  - resize and rotate are immediate
- `scripts/e2e-project.mjs` runs 11 checks: register, project, upload, save, reload and persistence.
- Pass an output directory to keep the screenshots: `node scripts/e2e-studio.mjs out/`.

## Studio controls

| Action | How |
|---|---|
| Orbit / zoom / pan | Left-drag on empty space / wheel / right-drag |
| Place artwork | Drag a library thumbnail onto the garment (a green outline means a printable zone), or click a thumbnail |
| Move / resize / rotate | Drag the artwork / drag a corner handle / drag the round knob (Shift snaps rotation to 15°) |
| Views | `F` front, `B` back, `L` left, `R` right, `T` top, `Home` reset |
| Edit | `Ctrl+Z` / `Ctrl+Y` undo/redo, `Ctrl+D` duplicate, `Del` delete, arrows nudge, `Ctrl+S` save |

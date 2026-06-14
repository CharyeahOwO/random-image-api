# Repository Guidelines

## Project Structure & Module Organization

A Node.js + Express random image API with an admin UI and optional edge deployments.

- `src/index.js` starts the app and wires middleware, routes, sessions, assets, and image serving.
- `src/routes/` holds public API and admin route handlers.
- `src/middleware/` holds auth, CSRF, and upload handling.
- `src/utils/` holds shared helpers and colocated tests.
- `views/` contains HTML templates; `public/assets/` contains browser JS and CSS.
- `cloudflare/` and `edgeone/` contain provider-specific workers, functions, manifests, scripts, and README files.

## Build, Test, and Development Commands

- `npm install` installs dependencies from `package-lock.json`.
- `npm run dev` runs the local server with Node watch mode.
- `npm start` runs `src/index.js` without watch mode.
- `npm run check` syntax-checks the server entry file.
- `npm test` runs the Vitest suite once.
- `npm run test:watch` runs Vitest in watch mode.
- `npm run cloudflare:manifest` and `npm run edgeone:manifest` generate provider manifests.

For local runs, copy `.env.example` to `.env` and change `ADMIN_PASSWORD` and `SESSION_SECRET`.

## Coding Style & Naming Conventions

Use ES modules (`import`/`export`) and target Node.js 20 or newer. Follow the existing style: two-space indentation, semicolons, single quotes, descriptive camelCase identifiers, and small focused modules. Keep route logic in `src/routes/`, request middleware in `src/middleware/`, and reusable helpers in `src/utils/`.

Avoid unrelated formatting churn. Put admin-only browser code under `public/assets/admin/`.

## Testing Guidelines

Tests use Vitest with Node environment and globals enabled. Name test files `*.test.js` and colocate them near the module they cover, as in `src/imageStore.test.js` and `src/utils/response.test.js`. Add tests for route parsing, storage behavior, upload validation, response helpers, and provider scripts when those areas change.

Run `npm test` before submitting changes. For entry-point edits, also run `npm run check`.

## Commit & Pull Request Guidelines

Recent history uses short imperative subjects, often prefixed with `feat:` or `fix:`; Chinese subjects also appear. Keep messages outcome-focused, for example `feat: add EdgeOne public API` or `fix: validate upload MIME type`.

Pull requests should include a summary, tests run, environment/config changes, and screenshots or short recordings for admin UI changes. Link related issues when available, and call out Docker, Cloudflare, or EdgeOne deployment impact.

## Security & Configuration Tips

Never commit real secrets, uploaded private images, or production `.env` files. Keep `.env.example` complete but safe. When changing auth, upload, CORS, rate limit, session, or CSRF behavior, document the impact and include focused tests where practical.

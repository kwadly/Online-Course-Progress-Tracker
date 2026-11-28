# Notes & Certificates service (Lamees) — port 3001

Students keep study notes (linked to their courses and modules) and upload their certificates.
Certificate files are stored in **S3** (on Floci); the database keeps only where each file is.

## Layers

| Layer | Files | Job |
|---|---|---|
| Presentation | `public/index.html`, `public/style.css`, `public/app.js` | Web page at http://localhost:3001 |
| Routes | `routes/notes.js`, `routes/certificates.js` | Which address calls which function, status codes |
| Services (business rules) | `services/noteService.js`, `services/certificateService.js` | Validation, ownership, enrollment checks, file rules, limits |
| Data | `repositories/noteRepository.js`, `certificateRepository.js`, `courseLookupRepository.js`, `fileStorage.js` | SQL on Neon (placeholders `$1, $2` only) and S3 calls |
| Helpers | `middleware/auth.js`, `middleware/upload.js`, `middleware/requestLogger.js`, `utils/http.js` | Token check, file upload limits, request log, errors |

## Endpoints (all need a **student** token: `Authorization: Bearer <token>`)

| Method & path | What it does | Success |
|---|---|---|
| `GET /api/health` | Health check (no token) | 200 |
| `POST /api/notes` | Create a note. JSON: `title`, `body` required; `tags` (list), `course_id`, `module_id` optional | 201 |
| `GET /api/notes` | My notes. Optional `?search=`, `?course_id=`, `?tag=`, `?page=`, `?limit=` (max 50) | 200 |
| `GET /api/notes/:id` | One of my notes | 200 |
| `PUT /api/notes/:id` | Replace one of my notes (same body as create) | 200 |
| `DELETE /api/notes/:id` | Delete one of my notes | 204 |
| `POST /api/certificates` | Upload. form-data: `file` (required), `course_id` (optional) | 201 |
| `GET /api/certificates` | My certificates | 200 |
| `GET /api/certificates/:id/download` | Download the file | 200 |
| `DELETE /api/certificates/:id` | Delete the row **and** the file in S3 | 204 |

Errors are always `{"error": "message"}` with 400, 401, 403, 404, 409 or 502.

## Business rules

1. Only students use this service (instructors get 403). A student only sees and changes **their own** notes and certificates (someone else's → 403, missing → 404).
2. A note linked to a course must be for a course the student is **actively** enrolled in (dropped/completed/never enrolled → 403). A linked module must belong to that course (→ 400). `module_id` without `course_id` → 400. Checked again on every edit.
3. Note limits: title ≤ 200 characters, body ≤ 10,000, at most 10 tags of ≤ 30 characters. Tags are saved lower-case without duplicates, so `?tag=Exam` finds `exam`.
4. Search looks in title and body, ignores letter case, and treats `%` and `_` as normal text.
5. Certificates: only pdf, png, jpg/jpeg, up to 5 MB. The extension **and** the first bytes of the file must match, so a renamed program is rejected.
6. A certificate may be linked to a course the student is enrolled in (active or completed).
7. At most 20 certificates per student (→ 409).
8. The file goes to S3 under a random key `certificates/<userId>/<uuid>.<ext>`; the table keeps only `storage_key`, which is never sent to the client. If saving the row fails, the S3 file is removed again. If S3 is down → 502 and no row is created.

## How it connects to the other services

- Same Neon database and same `JWT_SECRET` as Khaled's service, so his login tokens work here.
- Reads (never writes) Khaled's `enrollments`, `modules` and `courses` tables for rules 2 and 6, and to show course/module titles.
- The web page logs in through Khaled's `POST /api/auth/login`, loads the student's courses from `GET /api/enrollments/me` and modules from `GET /api/courses/:id`, then calls this service.

## Run it locally

```bash
cd notes-certificates
npm install
# .env (never commit it) — copy .env.example and fill in the values Khaled sent you
docker compose -f ../infra/floci/docker-compose.yml up -d     # Floci, if not running
aws s3 mb s3://course-tracker-certificates                     # once, creates the bucket in Floci
node server.js                                                 # Server running on http://localhost:3001
```

Khaled's service must also be running on port 3000 for login. Then open http://localhost:3001.

## Tests

- `npm test` runs 44 automated tests (success and failure cases) against the real database and S3. They create their own `lamees-test-…@test.com` users and courses and delete them at the end. See `docs/TESTING.md`.
- Postman: import `docs/notes-certificates.postman_collection.json`.

## Deploy on Floci

`bash notes-certificates/deploy/deploy.sh` from the project root. It uses S3, Lambda, API Gateway, IAM, Secrets Manager and CloudWatch Logs; the reason for each is at the top of the script.

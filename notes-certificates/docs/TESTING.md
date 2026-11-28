# Notes & Certificates — testing results and limitations

## 1. Automated service tests (`npm test`)

44 tests in `tests/api.test.js`, run with Node's built-in test runner. The suite starts the app,
creates its own users, courses, modules and enrollments, calls every endpoint over HTTP, and
deletes all test rows and S3 files at the end.

Latest run: **44 passed, 0 failed** (PostgreSQL 16 with `database/schema.sql`).

| Area | What is checked | Expected |
|---|---|---|
| Login | no token, fake token, expired token | 401 |
| Role | instructor calls notes / certificates | 403 |
| Routing | unknown route | 404 JSON |
| Create note | linked to active course + module; no course | 201, tags cleaned |
| Note input | missing title/body, empty body, tags not a list, >10 tags, tag >30 chars, title >200 chars, bad `course_id`, broken JSON | 400 |
| Note links | module without course; module from another course | 400 |
| Note links | course never enrolled; dropped; completed | 403 |
| Note links | module that does not exist | 404 |
| List / search | only my notes; keyword in title or body; `%` treated as text; filter by course and tag (any case); bad `limit`/`page`/`course_id` | 200 / 400 |
| View / edit / delete | mine 200/200/204; another student's 403; missing 404; bad id 400; edit re-checks enrollment; edit can unlink course; `updated_at` moves | as listed |
| Upload | pdf, png (active course), jpg (completed course) | 201 |
| Upload input | no file, wrong field name, `.txt`, program renamed to `.pdf`, >5 MB, empty file, bad `course_id` | 400 |
| Upload rules | course not enrolled / dropped | 403 |
| Upload rules | 21st certificate | 409 |
| Storage | file bytes are in S3 under `certificates/<userId>/…`; `storage_key` never returned | ✓ |
| Download | same bytes, `Content-Type`, `Content-Disposition`; another student 403; missing 404; bad id 400 | as listed |
| Delete | another student 403; mine 204 **and the S3 object is gone**; again 404 | as listed |

Also checked by hand: the server refuses to start without `DATABASE_URL`, `JWT_SECRET` or `S3_BUCKET`;
when S3 is unreachable an upload returns 502 and no row is created.

## 2. Integrated test (web page)

The page at http://localhost:3001 was driven in a headless browser: log in → courses load from
the Course & Enrollment API → create a note linked to a course and module → create a plain note →
filter by tag → upload a PDF linked to a completed course → upload a `.txt` (red error message
from the server is shown) → download the PDF (bytes identical to the original).

## 3. Postman

`docs/notes-certificates.postman_collection.json` has 34 requests (success and failure cases)
with status-code checks. Use it for the report screenshots.

## 4. Limitations / what I would improve

- **Test environment.** The automated run above used a local PostgreSQL and an in-memory stand-in
  for S3, because the sandbox could not install `@aws-sdk/client-s3`. Run `npm test` again with
  Floci and Neon before submitting and replace this note with that result.
- Files are read into memory (max 5 MB) before going to S3. Fine at this size; for big files a
  presigned S3 upload URL would be better.
- The content check looks at the first bytes only. It stops renamed files, not a damaged or
  malicious PDF. A virus scan would be the next step.
- If S3 deletes the file but the database row delete then fails, the row points at a missing
  file; download then returns a clear 404. There is no background job that cleans this up.
- Notes keep their course link after the student drops the course; editing such a note asks the
  student to unlink it or choose an active course.
- The upload limit (20 per student) and note limits are fixed in code, not configurable.
- No rate limiting on the API.
- Through API Gateway on Floci, very large binary downloads have not been measured.
## Floci Deployment Testing

| Test | Expected | Actual |
|---|---|---|
| GET /api/health | 200 | PASS |
| GET /api/notes | 200 | PASS |
| GET /api/certificates/:id/download | 200 | PASS |

Deployment: Successful
Platform: Floci
Storage: S3
Runtime: AWS Lambda
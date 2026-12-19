# Phase 6 — Testing and Hardening

**Exit criteria:** every test listed in the brief (§15) exists and passes in CI-style `npm test`. A security checklist is signed off. CPU time per request and tick is measured under the free-plan limit (or the limitation is documented).

## 6.1 Coverage audit against the brief
| Brief item | Where |
|---|---|
| FE: bulk selection, upload progress, schedule generation, custom date/time edit, calendar rendering, status updates | `apps/web/src/**/*.test.tsx` |
| BE: auth, R2 URL generation, video metadata, DB ops, OAuth, scheduling logic, state transitions | `apps/worker/test/**` + `packages/shared/test/**` |
| Scheduler matrix | phase-5 §5.8 |
- **Done when:** every row links to at least one test file.

## 6.2 Failure-scenario drills (staging on the Neon branch + test R2 bucket)
- Kill a tick between stages (a test hook throws) and confirm recovery on the next tick.
- Make a video URL return 404 (delete the object) → FAILED/PERMANENT with a clear message.
- Revoke the token in Meta → INVALID, banner, notification. Reconnect → jobs resume.

## 6.3 Timezone suite
- Slot generation and calendar placement for Asia/Kolkata, America/New_York (DST), Europe/London (DST), Pacific/Auckland. Changing the default timezone doesn't move already scheduled UTC instants (it only changes how they're shown).

## 6.4 Upload limits
- Over-limit size rejected server-side even if the client check is bypassed. Wrong content type rejected. Storage headroom enforced. Multipart resume and abort.

## 6.5 Duplicate prevention
- DB constraint tests (second active post for the same video fails), the API returns a 409 with a readable message, and the UI shows the conflict.

## 6.6 Security pass
- [ ] No secrets in `apps/web` bundle (grep the build output for key prefixes).
- [ ] Cookies `__Host-`, HttpOnly, Secure, SameSite=Lax.
- [ ] CSRF required on every non-GET request.
- [ ] Rate limits on login, upload init, and IG test endpoints.
- [ ] Zod on every input. Errors never leak stack traces or SQL.
- [ ] Tokens encrypted at rest and absent from logs (`publishing_logs.metadata` check).
- [ ] Security headers: CSP (`media-src` R2 domain), `X-Content-Type-Options`, `Referrer-Policy`, `frame-ancestors 'none'`.
- [ ] R2 CORS limited to the app origin. Presigned URL expiry 15 minutes.
- [ ] Filenames are never used in object keys.

## 6.7 Performance and limits
- Measure CPU time for login, upload init and a full tick with `wrangler tail` or the dashboard metrics. Tune the PBKDF2 iterations and batch sizes.
- Lighthouse and accessibility check (keyboard navigation, focus rings, aria labels, contrast) on Dashboard, Library and Schedule.

## 6.8 UX polish
- Empty, loading and error states on every page. Confirmation on all destructive actions. Mobile layouts (sidebar becomes a sheet, tables become cards).

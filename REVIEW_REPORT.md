# REVIEW_REPORT

Decision: FAIL_REPAIR_REQUIRED
Task ID: 20261117-madarcore-self-contained-runtime-upgrade
Plan revision reviewed: 2
Review date: 2026-11-18
Reviewer: Codex
Rejected handoff state: `READY_FOR_CODEX_LEVEL_C_RETEST_SELF_CONTAINED_RUNTIME`

## Verified positives

- Replacement ZIP SHA-256 is `b646f4731b2767bd076c8a76e69a3db9b684dc18cdc64f11ca20d81896799f72` and matches its `.sha256` file.
- Runtime metadata records supported Node `v20.20.2` and the expected runtime statistics.
- The payload is packaged as `server-runtime.zip`; the outer manifest/file-count performance problem was materially reduced.
- Focused FT-12 exits 0 and prints PASS, but that PASS is invalid for the reason below.

## Blocking findings

### R3-01 — P0 — Verified staged runtime is deleted before production deployment

`apply-madarcore-upgrade.ps1` extracts and verifies the candidate runtime during Phase 3, then its Phase-3 `finally` block unconditionally removes `$stagedRuntimeDir`. Phase 4 subsequently invokes the production Prisma CLI and `Deploy-VerifiedRuntimeGuarded` using paths under that deleted directory.

Independent reproduction preserved the FT-12 lab and read the actual report:

```text
result: ROLLBACK_SUCCESS
stateMachine: ROLLBACK_SUCCESS
acceptance: SUCCESS
deployment: IN_PROGRESS
health: NOT_STARTED
error: Staged runtime directory does not exist: ...\.staging_runtime_<guid>
deploymentMs: 0
```

Therefore the current artifact cannot deploy successfully. Level C would fail before the intended post-swap health boundary.

### R3-02 — P0 — FT-12 reports a false PASS without proving a post-swap failure

FT-12 accepts any `ROLLBACK_SUCCESS` plus restored baseline markers. It does not assert that files were swapped, the candidate became active, or the rollback trigger occurred in health/post-deployment verification. Because R3-01 causes a pre-swap failure, FT-12 still passes and its message incorrectly states that rollback occurred after swap.

### R3-03 — P1 — Build and test scripts contain a workstation-specific Node path

Both `tools/build-madarcore-client-upgrade.ps1` and `tools/test-madarcore-client-upgrade.ps1` hard-code `E:\NODS JS20.2`. This makes the tooling non-portable and can silently select a machine-specific executable. Supported Node enforcement is required, but the path must be supplied explicitly or discovered deterministically rather than committed as a local drive constant.

### R3-04 — P1 — Handoff hygiene is incomplete

- `git diff --check` fails on trailing whitespace in `IMPLEMENTATION_REPORT.md` and `tools/test-madarcore-client-upgrade.ps1`.
- No implementation/reporting commits exist for Revision 2; all implementation remains uncommitted.
- Workflow documents still show the prior active/fail state, so the report status alone cannot transition the task.

## Decision

Do not run PostgreSQL Level C and do not send the ZIP to a client. The ZIP with SHA-256 `b646f4731b2767bd076c8a76e69a3db9b684dc18cdc64f11ca20d81896799f72` is `REJECTED_NOT_DEPLOYABLE`.

Antigravity may perform only the corrections in the active `REPAIR_REQUEST.md`. Codex will first re-run the strengthened focused FT-12 and inspect its preserved report; Level A/B and Level C remain blocked until that gate is genuine.

## Optical order enhancements — local PASS, NOT_DEPLOYED
Reviewed against 0ea64f7. Full Jest run on isolated PostgreSQL passed 610/610 across 50 suites, with independent optical order, delivery, accounting, tenant, retry and browser checks as recorded in IMPLEMENTATION_REPORT.md. Test server stopped. Route evidence in sidebar-release/workflow-history/optical-phase5/optical-selection-routes.json. No migration or production access. Limits include per-page label suggestions, manual specialist attestation and fitting revenue attributed to the frame on the stock-backed sales invoice. Roll out server and UI together. Keep compatible delivery handling for stored fee orders on any later downgrade.

## Internal purchase requests — local PASS, NOT_DEPLOYED
Reviewed new table migration against clean b393470. Both disposable PostgreSQL databases were backed up before applying SQL in one transaction. Prisma diff returned no difference. Ledger, batch, supplier payments and PO counts unchanged by approvals. Rejected unauthorized and cross-tenant access, wrong branches, invalid amounts, repeat decisions and self review. Verified approval races and rejection reason. npm builds, browser tests and real isolated controller tests exited zero. Full Jest log request-regression.log, 610/610 passed. Branch deletion restricted where request history exists. Authorization is role-based, without per-user overrides. Approval records the internal decision only and is not a new condition for existing purchasing routes. Production requires separate backup, migration approval and deployment.

## Request conversion — local PASS, NOT_DEPLOYED
Checked additive nullable columns, unique order link and FK, conditional transition, ACL and pricing. Real isolated PostgreSQL tests passed for denied cross-company and branch access, missing supplier approval, tampered lines, duplicate conversion and receipt, rollback, quantities, debt and durable accounting event. Final journal posting by the asynchronous worker was not tested. Both builds, mocked browser workflow and 610 Jest tests in 50 suites passed. Local evidence in convert-build.log, convert-front.log, convert-regression.log and workflow-history/optical-phase5/conversion-routes.json. No changes to the previous migration. Deploy request creation migration before conversion migration after backup and separate production approval.

## Purchase accounting release — local test PASS, production pending
Build and real outbox and supplier-payment test passed on fresh ci_test_101441158 with both reviewed migrations and a documented zero opening for the synthetic supplier. Receipt 640, cash opening 1000, partial 40, final 600. AP 640/600/0, cash 1000/960/360, stock 640, zero variance throughout. Verified one purchase journal and two supplier payment journals with balanced postings. No production transactions tested. First reused lab also retried an unrelated unconfigured test event, so the definitive run was repeated on a fresh database, final-acc.log. Require successful PR checks, pre-release backup and scoped production migration before rollout.
## Online release 1b47775 and calendar test review
PR 14 passed including 610 tests. Production Neon had one earlier manual snapshot and point-in-time recovery. No extra snapshot slot. Reference 2027-01-01 09:36:50 UTC, after additive transaction at 09:38:00 UTC counts unchanged for companies, customers, sale lines, inventory transactions, optical orders, supplier payments, purchase orders and journals (6/1/0/11/0/0/2/1). PurchaseRequest empty with 19 columns, 6 indexes, 3 validated foreign keys. Both branches updated. Public UI and API verified including protected route 401. No production transactions.
Run 53120638879 after rollover failed eight date-dependent assertions. Reviewed test-only repair against 1b47775. No runtime changes or relaxed totals. Git diff check clean. Require successful isolated CI before merging tests.
## Fast start and immediate posting — local PASS, NOT_DEPLOYED
Reviewed changes based on 1fe6d8f. No Prisma schema, live hosting, or customer records modified. Initial Nest verification caught an extra SettingsModule Prisma client, resolved by sharing PrismaModule. Final application context confirmed one client. Transaction rollback leaves no event, failed post stays durable and duplicate retries produce one journal. Browser test disconnected both test server and browser before opening POS from service worker. Initial JS transfer reduction is not an end-to-end performance claim. 610/610 regression and 27/27 security checks passed on final code. Keep live rollout separate. Pending processing requires the Render process to be running and terminal failures need review. Rollback uses the previous application version and retains durable events.

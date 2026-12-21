<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-11-006</b></td>
<td align="center"><b><i>Performance Testing</i></b><br><i>Testing</i></td>
<td align="center"><sub>Last updated</sub><br><b>21/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-11-006 updated=2026-12-21 by="Ntokozo Maselala" body=41167f660bb3 -->

# Performance Testing

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** 1e0387ba, 2026-12-21

Performance has agreed targets and a check that judges a running API against
them (QA-08, agreed by the owner on 19 December 2026). The targets, how to run
the check and what its exit codes mean are in
[Quality gates](../../../docs/engineering/QUALITY_GATES.md#performance-targets);
this page only points to them.

| What | Where |
|---|---|
| The targets (25 people, reads p95 500 ms, exports 10 s, writes p95 1 s, no failures) | `docs/engineering/QUALITY_GATES.md`, "Performance targets", and `afrinov-platform/apps/backend/src/shared/performance-targets.ts` (change both together) |
| The check | `npm run check:performance --workspace=@afrinov/backend` (`apps/backend/scripts/check-performance.ts`). Read-only by default; `--writes` only on a stack that is thrown away, with `PERF_THROWAWAY_DATABASE=yes` |
| How it judges | `judge()` in `apps/backend/src/shared/performance-targets.ts`, unit-tested in `performance-targets.test.ts` beside it |
| Results so far | `docs/quality-assurance/TEST_EXECUTION_REPORT.md`, X-09 (the baseline) and QA-08 (every target met on a developer machine, at the target load and under stress) |
| When it runs before go-live | `afrinov-docs/docs/12-operations/deployment.md`, Part 9, step 3: on the rehearsal, at the end of the parallel run |

**Not measured yet.** The production server (nothing is deployed, OPS-01);
the process's memory and CPU; how long the screens take to draw. The check
doesn't run in CI: it needs a running API and an account to sign in as,
which CI doesn't start. It can run on any stack; only a run on hardware sized
like production counts as evidence for go-live.

*Unverified:* the earlier sizing basis (the `Project Material Issued` sheet
had 4,514 rows) comes from the July workbook and has not been re-checked
against the workbook now in the repository root.

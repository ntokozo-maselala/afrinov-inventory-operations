<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-QA-002</b></td>
<td align="center"><b><i>Quality assurance</i></b><br><i>Index</i></td>
<td align="center"><sub>Last updated</sub><br><b>18/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-QA-002 updated=2026-12-18 by="Ntokozo Maselala" body=3ffaaa91335d -->

# Quality assurance

**Status:** DRAFT · **Owner:** Product/Engineering · **Baseline:** `63b80e62`, 2026-12-18

The system integration testing, verification and validation of the Afrinov
platform. This folder holds the evidence package of the run of 18 December
2026. The engineering gates, security controls and the platform's release
verdict stay in [`docs/engineering/`](../engineering/README.md).

**Does the application demonstrably work as an integrated system?** Yes, in
the code, on the evidence below. The two input-handling defects it found
(QA-01, QA-02) are fixed and verified. It is still **not release ready**, because nothing is installed
on a production host (OPS-01) and a leaked password has no recorded rotation
(SEC-07). See the [release assessment](RELEASE_ASSESSMENT.md).

| Document | What it holds |
|---|---|
| [System inventory](SYSTEM_INVENTORY.md) | Architecture, modules, dependencies, API and data model, business processes, existing tests, environment, risks |
| [Test plan](TEST_PLAN.md) | Scope, exclusions, safety, test data, techniques, risk priorities, entry and exit criteria |
| [Requirements traceability](REQUIREMENTS_TRACEABILITY.md) | 188 + 47 requirements, how each is verified, hand checks, gaps, open business questions |
| [Test execution report](TEST_EXECUTION_REPORT.md) | Experiments X-01 to X-16, with hypothesis, procedure, observation and conclusion, including failed and invalid runs |
| [Defect register](DEFECT_REGISTER.md) | QA-01 to QA-08 |
| [Release assessment](RELEASE_ASSESSMENT.md) | Verdict, statistics, workflow results, limitations, actions |
| [`evidence/summary.json`](evidence/summary.json) | Totals for every experiment. The run's four CSV tables (requirements matrix, route coverage, authorization matrix, client fence) are kept outside git, because the repository ignores every `*.csv` |

The race tests written for this run are in
`afrinov-platform/apps/backend/integration/concurrent-decisions.real-http.test.ts`.

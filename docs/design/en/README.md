# Detailed Design Documents (English)

English versions of the design documents in [docs/design/](../README.md). The Korean documents are the originals (STE-KO). Each English file has the same structure as its Korean original: the same headings, tables, diagrams, and IDs. When a Korean document changes, update its English version in the same commit.

Numbering: DS-01–09 are Phase 0, DS-10–29 are Phase 1, and DS-30 onward are Phase 2 and later. DS-07–09 and DS-26–29 are reserved. There are 22 documents now (DS-01–06, DS-10–25).

## Phase 0 Confirmation and Template Files

- The Leader confirms the Phase 0 documents (DS-01–06) with the [checklist](phase0-review-checklist.md) (plan Appendix B).
- Draft templates for PRD, ADR, Spec, and decision records are in [`templates/docs/`](../../../templates/docs/) (plan §19.2).

## Template Map

Sections of the design documents map to the sections of the Technical Spec template (plan §19.2, Appendix C) as follows.

| Technical Spec template section | Design document section |
|---|---|
| Introduction (problem, goals, assumptions) | 1 Conclusion, 2 Context |
| Existing and proposed solutions (pros and cons) | 5 Decisions and Alternatives (alternatives tables) |
| External components | 3 Scope (out of scope and owning documents) |
| Architecture | 4 Structure, 6 Data Model, 7 Interface Signatures |
| Performance | Caps and time values inside 5 Decisions and Alternatives. Omitted when not applicable |
| Test plan | 10 Test Cases, 12 Step Verification |
| Monitoring and alerting | 8 Error Handling. Metrics and alerts are in DS-24 |
| Cost | Work IDs in the header table (hours in plan Appendix F) |
| Security and privacy | 9 Security Considerations |
| Work (timelines, milestones, future work) | 11 Change Scope, 12 Step Verification, 15 Open Questions |
| Related works, references | Input and related decisions in the header table, plan Appendix C |
| (Flywheel addition) | 13 Do Not, 14 Consequences (the ADR consequences section) |

Design documents are human-read artifacts too. When editing them, check for AI writing patterns with the pattern list of the borrowed Skill humanizer (plan §11.5.1). Where it differs from STE-KO, follow STE-KO. A document that changes self-modification paths lists them (`self_mod_paths`) in its "Change Scope" section (plan §8.10 rule 11).

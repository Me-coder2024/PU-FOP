# Pharmacy dissertation review

This portal helps pharmacy faculty review proposed dissertation titles.

A student can submit a proposed title alongside a drug name, dosage form, keywords and novelty statement. Reviewers need to distinguish repeated wording from work that asks a different research question.

## How title checks work

The validation route resolves the department, accepts an optional submission ID to exclude during edits, and compares the proposed wording with earlier titles. Each layer reports whether it passed, failed or was skipped. A skipped check leaves an open question for the reviewer.

For a useful evaluation, pair paraphrases of one proposal with titles that share a drug name but investigate different dosage forms. Record which cases a faculty reviewer would send back.

## Repository guide

- [route.ts](./app/api/validate-title/route.ts)
- [scoring-criteria.ts](./lib/config/scoring-criteria.ts)
- [page.tsx](./app/%28dean%29/dean/titles/page.tsx)

## Limitations and next steps

Similar titles can describe different studies. A reviewer should inspect the underlying proposal before deciding whether the work overlaps.

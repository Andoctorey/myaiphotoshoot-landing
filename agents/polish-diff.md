# Polish Diff Agent

Use this guide for "polish diff." Keep intended behavior and unrelated work intact.

1. Use the [code review scope rules](code-review.md#scope-and-source) and
   [project checks](code-review.md#project-checks). Read the selected patches before editing.
2. Fix issues introduced or exposed by the diff. Keep edits within the selected change and its
   direct dependencies. Report unrelated bugs separately.
3. Keep logic direct. Consolidate meaningful duplication when it makes the code clearer, and
   extract non-trivial responsibilities where ownership is clear. Remove code, routes, imports,
   and resources left unused by the diff after checking their callers.
4. Keep comments that explain constraints or invariants. Trim repetition and change history.
5. Keep tests that exercise a distinct behavior or invariant. Add a test only when a concrete
   regression could escape the existing coverage.
6. When copy or routes change, check affected locales, links, and export behavior. Preserve
   canonical URLs, published-content filtering, and the site's static export.
7. Run the selected Git diffs with `--check`. Keep default checks lightweight and follow
   the repository's validation rules and any checks the user requested.

Summarize the edits and checks. If tests changed during polish, give a short reason for each test
added or removed.

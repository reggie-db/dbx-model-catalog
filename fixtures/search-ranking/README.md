# Search ranking contract

This fixed catalog exercises broad family, explicit version, and fuzzy searches
without depending on the scheduled public catalog. GPT-6.2 Sol has rank-one
evidence dated January 2025 with ten votes. GPT-6.2 Astra has rank-five evidence
dated December 2026 with 50,000 votes. The latter must rank first for `gpt`;
median rank alone is not the search policy.

The records use controlled evidence, not a historical leaderboard snapshot.
Keep the catalog timestamp fixed. After editing `catalog.json`, regenerate
`search-index.json` with the Python-owned `build_catalog_search_index` and
`dump_published_json` functions. Both polyglot contract tests and the explorer
tests consume these files. Published-data parity and client source-dispatch
tests continue to read the scheduled catalog.

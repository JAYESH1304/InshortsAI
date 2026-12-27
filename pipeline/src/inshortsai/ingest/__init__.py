"""Job 6: ingestion. Fetch configured sources, extract and normalize articles, store them.

Run with `inshortsai ingest`. Safe to re-run: known articles are skipped before
any page is fetched, and inserts are idempotent on canonical_url.
"""

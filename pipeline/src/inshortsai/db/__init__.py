"""Database access. The pipeline talks to Supabase Postgres directly with psycopg."""

from inshortsai.db.connection import DatabaseConfigError, DatabaseConnectionError, connect

__all__ = ["DatabaseConfigError", "DatabaseConnectionError", "connect"]

"""Database access. The pipeline talks to Supabase Postgres directly with psycopg."""

from ai_daily.db.connection import DatabaseConfigError, DatabaseConnectionError, connect

__all__ = ["DatabaseConfigError", "DatabaseConnectionError", "connect"]

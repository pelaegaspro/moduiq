#!/usr/bin/env python3
"""ModuIQ migration runner.

Uses MIGRATION_DATABASE_URL (owner/migration role). Never use runtime role URLs.
Applies numbered migrations in order, one transaction per migration, and records
filename + SHA-256 checksum in platform.schema_migrations.
"""

from __future__ import annotations

import argparse
import hashlib
import os
import re
import sys
from dataclasses import dataclass
from pathlib import Path

import psycopg

MIGRATION_DIR = Path(__file__).resolve().parent / "migrations"
FILENAME_RE = re.compile(r"^(\d{3})_([a-z0-9_]+)\.sql$")
APP_ROLES = {"moduiq_auth", "moduiq_runtime", "moduiq_worker", "moduiq_readonly"}

TRACKING_DDL = """
CREATE TABLE IF NOT EXISTS platform.schema_migrations (
    version TEXT PRIMARY KEY CHECK (version ~ '^[0-9]{3}$'),
    filename TEXT NOT NULL,
    checksum TEXT NOT NULL CHECK (char_length(checksum) = 64),
    applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    applied_by TEXT NOT NULL DEFAULT current_user
);

ALTER TABLE platform.schema_migrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform.schema_migrations FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS migrator_all ON platform.schema_migrations;
CREATE POLICY migrator_all ON platform.schema_migrations
    FOR ALL TO moduiq_migrator USING (true) WITH CHECK (true);

REVOKE ALL ON platform.schema_migrations
    FROM PUBLIC, moduiq_auth, moduiq_runtime, moduiq_worker, moduiq_readonly;
GRANT SELECT, INSERT, UPDATE ON platform.schema_migrations TO moduiq_migrator;
"""

MARKERS = [
    ("020", "security.oauth_clients", "table"),
    ("021", "application_engine.screen_drafts", "table"),
    ("022", "platform.tenants.db_mode", "column"),
    ("023", "crm.pipelines", "table"),
    ("024", "crm.fulfillment_orders", "table"),
]


@dataclass(frozen=True)
class Migration:
    version: str
    filename: str
    path: Path
    checksum: str


def discover_migrations(directory: Path) -> list[Migration]:
    if not directory.is_dir():
        raise SystemExit(f"Migration directory not found: {directory}")

    by_version: dict[str, Migration] = {}
    for path in sorted(directory.iterdir()):
        if path.is_dir() or path.suffix.lower() != ".sql":
            continue
        match = FILENAME_RE.match(path.name)
        if not match:
            continue
        version = match.group(1)
        if version in by_version:
            raise SystemExit(
                "Duplicate migration number "
                f"{version}: {by_version[version].filename} and {path.name}. "
                "Renumber one file before continuing."
            )
        checksum = hashlib.sha256(path.read_bytes()).hexdigest()
        by_version[version] = Migration(version, path.name, path, checksum)
    return [by_version[key] for key in sorted(by_version)]


def require_url() -> str:
    url = os.environ.get("MIGRATION_DATABASE_URL", "").strip()
    if not url:
        raise SystemExit(
            "MIGRATION_DATABASE_URL is not set. Set it to the migration/owner "
            "connection string. Never use a runtime API role here."
        )
    return url


def connect(url: str) -> psycopg.Connection:
    try:
        conn = psycopg.connect(url, connect_timeout=15)
    except Exception as exc:  # noqa: BLE001 - never echo the URL
        raise SystemExit(f"Could not connect to the migration database: {type(exc).__name__}")
    conn.autocommit = False
    with conn.cursor() as cur:
        cur.execute("SELECT current_user")
        role = cur.fetchone()[0]
    if role in APP_ROLES:
        conn.close()
        raise SystemExit(
            f"Refusing to run migrations as application role {role}. "
            "Use the owner or migration role."
        )
    with conn.cursor() as cur:
        cur.execute("SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'moduiq_migrator')")
        migrator_exists = bool(cur.fetchone()[0])
        can_migrate = True
        if migrator_exists:
            cur.execute("SELECT pg_has_role(current_user, 'moduiq_migrator', 'MEMBER')")
            can_migrate = bool(cur.fetchone()[0])
    if not can_migrate:
        conn.close()
        raise SystemExit(
            "Current database role is not a member of moduiq_migrator. "
            "Run as the migration/owner role that completed bootstrap."
        )
    conn.rollback()
    return conn


def tracking_exists(conn: psycopg.Connection) -> bool:
    with conn.cursor() as cur:
        cur.execute("SELECT to_regclass('platform.schema_migrations') IS NOT NULL")
        exists = bool(cur.fetchone()[0])
    conn.rollback()
    return exists


def schema_exists(conn: psycopg.Connection) -> bool:
    with conn.cursor() as cur:
        cur.execute("SELECT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'platform')")
        exists = bool(cur.fetchone()[0])
    conn.rollback()
    return exists


def ensure_tracking(conn: psycopg.Connection) -> None:
    if not schema_exists(conn):
        raise SystemExit(
            "platform schema is missing. Apply 000_database_bootstrap.sql first."
        )
    with conn.transaction():
        with conn.cursor() as cur:
            cur.execute("SET LOCAL ROLE moduiq_migrator")
            cur.execute(TRACKING_DDL)


def fetch_applied(conn: psycopg.Connection, require_table: bool = False) -> dict[str, tuple[str, str]]:
    if not tracking_exists(conn):
        if require_table:
            raise SystemExit(
                "platform.schema_migrations is missing. Run baseline first for an "
                "existing database, or apply on a fresh database."
            )
        return {}
    with conn.transaction():
        with conn.cursor() as cur:
            cur.execute("SET LOCAL ROLE moduiq_migrator")
            cur.execute(
                "SELECT version, filename, checksum FROM platform.schema_migrations ORDER BY version"
            )
            return {row[0]: (row[1], row[2]) for row in cur.fetchall()}


def verify_applied_checksums(
    migrations: list[Migration], applied: dict[str, tuple[str, str]]
) -> None:
    for migration in migrations:
        if migration.version not in applied:
            continue
        old_filename, old_checksum = applied[migration.version]
        if old_filename != migration.filename or old_checksum != migration.checksum:
            raise SystemExit(
                f"Checksum/name mismatch for version {migration.version}: "
                f"recorded {old_filename} ({old_checksum[:12]}), "
                f"file is {migration.filename} ({migration.checksum[:12]}). "
                "Do not edit applied migrations; add a new migration instead."
            )


def record_applied(conn: psycopg.Connection, migration: Migration, applied_by: str | None = None) -> None:
    with conn.transaction():
        with conn.cursor() as cur:
            cur.execute("SET LOCAL ROLE moduiq_migrator")
            if applied_by is None:
                cur.execute(
                    """
                    INSERT INTO platform.schema_migrations (version, filename, checksum, applied_by)
                    VALUES (%s, %s, %s, current_user)
                    """,
                    (migration.version, migration.filename, migration.checksum),
                )
            else:
                cur.execute(
                    """
                    INSERT INTO platform.schema_migrations (version, filename, checksum, applied_by)
                    VALUES (%s, %s, %s, %s)
                    """,
                    (migration.version, migration.filename, migration.checksum, applied_by),
                )


def execute_migration(conn: psycopg.Connection, migration: Migration) -> None:
    sql = migration.path.read_text(encoding="utf-8")
    with conn.transaction():
        with conn.cursor() as cur:
            cur.execute(sql)
            cur.execute("RESET ROLE")
            cur.execute("SET LOCAL ROLE moduiq_migrator")
            cur.execute(
                """
                INSERT INTO platform.schema_migrations (version, filename, checksum, applied_by)
                VALUES (%s, %s, %s, current_user)
                """,
                (migration.version, migration.filename, migration.checksum),
            )


def execute_bootstrap_only(conn: psycopg.Connection, migration: Migration) -> None:
    sql = migration.path.read_text(encoding="utf-8")
    with conn.transaction():
        with conn.cursor() as cur:
            cur.execute(sql)
            cur.execute("RESET ROLE")


def cmd_status(conn: psycopg.Connection, migrations: list[Migration]) -> int:
    applied = fetch_applied(conn)
    verify_applied_checksums(migrations, applied)
    pending = [m for m in migrations if m.version not in applied]
    print(f"Migrations found: {len(migrations)}")
    print(f"Applied: {len(applied)}")
    print(f"Pending: {len(pending)}")
    for migration in pending:
        print(f"  pending {migration.version} {migration.filename}")
    return 0


def cmd_preflight(conn: psycopg.Connection, migrations: list[Migration]) -> int:
    applied = fetch_applied(conn)
    if applied:
        verify_applied_checksums(migrations, applied)
    print(f"Schema migrations tracked: {len(applied)}")
    pending = [m for m in migrations if m.version not in applied]
    print(f"Pending migrations: {len(pending)}")
    for migration in pending:
        print(f"  pending {migration.version} {migration.filename}")

    with conn.transaction():
        with conn.cursor() as cur:
            for version, marker, kind in MARKERS:
                if kind == "table":
                    cur.execute("SELECT to_regclass(%s) IS NOT NULL", (marker,))
                else:
                    schema, table, column = marker.split(".")
                    cur.execute(
                        """
                        SELECT EXISTS (
                            SELECT 1 FROM information_schema.columns
                            WHERE table_schema = %s AND table_name = %s AND column_name = %s
                        )
                        """,
                        (schema, table, column),
                    )
                present = bool(cur.fetchone()[0])
                tracked = version in applied
                if present and not tracked:
                    print(f"  WARNING {version} marker exists but migration is not tracked: {marker}")
                elif tracked and not present:
                    print(f"  WARNING {version} tracked but marker is missing: {marker}")
                else:
                    print(f"  marker {version} {marker}: {'present' if present else 'missing'}")
    return 0


def cmd_baseline(conn: psycopg.Connection, migrations: list[Migration], through: str) -> int:
    if not re.fullmatch(r"\d{3}", through):
        raise SystemExit("--through must be a 3-digit migration number, e.g. 019")
    ensure_tracking(conn)
    applied = fetch_applied(conn, require_table=True)
    verify_applied_checksums(migrations, applied)
    selected = [m for m in migrations if m.version <= through]
    if not selected:
        raise SystemExit(f"No migration files found at or below {through}")
    inserted = 0
    with conn.transaction():
        with conn.cursor() as cur:
            cur.execute("SET LOCAL ROLE moduiq_migrator")
            for migration in selected:
                if migration.version in applied:
                    continue
                cur.execute(
                    """
                    INSERT INTO platform.schema_migrations (version, filename, checksum, applied_by)
                    VALUES (%s, %s, %s, 'baseline')
                    """,
                    (migration.version, migration.filename, migration.checksum),
                )
                inserted += 1
    print(f"Baseline recorded through {through}: {inserted} new row(s), {len(selected)} total.")
    print("No SQL migration files were executed.")
    return 0


def cmd_apply(conn: psycopg.Connection, migrations: list[Migration], dry_run: bool) -> int:
    if not tracking_exists(conn):
        if not schema_exists(conn):
            bootstrap = next((m for m in migrations if m.version == "000"), None)
            if bootstrap is None:
                raise SystemExit("000_database_bootstrap.sql is required for a fresh database.")
            if dry_run:
                print(f"Would apply fresh bootstrap {bootstrap.filename}")
            else:
                execute_bootstrap_only(conn, bootstrap)
                ensure_tracking(conn)
                record_applied(conn, bootstrap, "bootstrap")
        else:
            raise SystemExit(
                "platform.schema_migrations is missing on an existing database. "
                "Run baseline --through 019 after verifying the schema first."
            )

    ensure_tracking(conn)
    applied = fetch_applied(conn, require_table=True)
    verify_applied_checksums(migrations, applied)
    pending = [m for m in migrations if m.version not in applied]
    if not pending:
        print("Database is up to date.")
        return 0
    if dry_run:
        print("Dry run. Pending migrations:")
        for migration in pending:
            print(f"  {migration.version} {migration.filename}")
        return 0
    for migration in pending:
        print(f"Applying {migration.version} {migration.filename} ...", flush=True)
        execute_migration(conn, migration)
        print("  done", flush=True)
    print("All pending migrations applied.")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="ModuIQ SQL migration runner")
    parser.add_argument("--dir", type=Path, default=MIGRATION_DIR, help="Migration directory")
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("status", help="Show applied and pending migrations")
    sub.add_parser("preflight", help="Read-only production preflight report")
    baseline = sub.add_parser("baseline", help="Record existing migrations as applied without running SQL")
    baseline.add_argument("--through", required=True, help="Last version to record, e.g. 019")
    apply = sub.add_parser("apply", help="Apply pending migrations in order")
    apply.add_argument("--dry-run", action="store_true", help="List pending migrations only")
    args = parser.parse_args()

    migrations = discover_migrations(args.dir)
    conn = connect(require_url())
    try:
        if args.command == "status":
            return cmd_status(conn, migrations)
        if args.command == "preflight":
            return cmd_preflight(conn, migrations)
        if args.command == "baseline":
            return cmd_baseline(conn, migrations, args.through)
        if args.command == "apply":
            return cmd_apply(conn, migrations, args.dry_run)
    finally:
        conn.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())

-- Nexora OS Phase 1A v2.8 — Database Bootstrap
-- Run ONCE as the Neon project owner role.
-- PREREQUISITE: Confirm Neon permits BYPASSRLS on custom roles before proceeding.
-- Set passwords on the 4 LOGIN roles out of band after running this script.

CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS citext WITH SCHEMA extensions;

REVOKE CREATE ON SCHEMA public FROM PUBLIC;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'moduiq_migrator') THEN
        CREATE ROLE moduiq_migrator NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'moduiq_security_definer') THEN
        CREATE ROLE moduiq_security_definer NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE BYPASSRLS;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'moduiq_auth') THEN
        CREATE ROLE moduiq_auth LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'moduiq_runtime') THEN
        CREATE ROLE moduiq_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'moduiq_worker') THEN
        CREATE ROLE moduiq_worker LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'moduiq_readonly') THEN
        CREATE ROLE moduiq_readonly LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
    END IF;
END $$;

-- Explicit PG16 memberships for the executing Neon owner role
GRANT moduiq_migrator TO CURRENT_USER;
GRANT moduiq_security_definer TO CURRENT_USER;
GRANT moduiq_security_definer TO moduiq_migrator;

REVOKE moduiq_migrator, moduiq_security_definer
    FROM moduiq_auth, moduiq_runtime, moduiq_worker, moduiq_readonly;

ALTER ROLE moduiq_auth SET search_path = platform, security, extensions;
ALTER ROLE moduiq_runtime SET search_path = platform, application_engine, security, extensions;
ALTER ROLE moduiq_worker SET search_path = platform, application_engine, security, extensions;
ALTER ROLE moduiq_readonly SET search_path = platform, application_engine, security, extensions;

-- Global default privilege hardening (no IN SCHEMA)
ALTER DEFAULT PRIVILEGES FOR ROLE moduiq_migrator, moduiq_security_definer
    REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

CREATE SCHEMA IF NOT EXISTS platform AUTHORIZATION moduiq_migrator;
CREATE SCHEMA IF NOT EXISTS security AUTHORIZATION moduiq_security_definer;
CREATE SCHEMA IF NOT EXISTS application_engine AUTHORIZATION moduiq_migrator;

GRANT USAGE ON SCHEMA extensions
    TO moduiq_migrator, moduiq_security_definer, moduiq_auth, moduiq_runtime, moduiq_worker, moduiq_readonly;

SET ROLE moduiq_migrator;
CREATE OR REPLACE FUNCTION platform.set_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END; $$;
RESET ROLE;

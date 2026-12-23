-- Migration 019: Expand outbound MCP connector provider catalog
-- Run as neondb_owner with -v ON_ERROR_STOP=1 after 000-018.
-- Widens only the provider CHECK constraint on integrations.tenant_connections.
-- RLS, FORCE RLS, policies, grants and vault helpers from 012 are unchanged.

SET ROLE moduiq_migrator;
SET search_path = integrations, security, platform, extensions, pg_catalog;

ALTER TABLE integrations.tenant_connections
    DROP CONSTRAINT IF EXISTS tenant_connections_provider_check;

ALTER TABLE integrations.tenant_connections
    ADD CONSTRAINT tenant_connections_provider_check CHECK (provider IN (
        'slack', 'notion', 'linear', 'n8n', 'custom_mcp',
        'gmail', 'google_calendar', 'google_drive',
        'github', 'hubspot', 'salesforce',
        'jira', 'asana', 'trello',
        'stripe', 'shopify', 'zapier', 'airtable'
    ));

RESET ROLE;

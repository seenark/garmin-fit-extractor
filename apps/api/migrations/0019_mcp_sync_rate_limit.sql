-- MCP `sync_garmin` is limited to one call per 5 minutes per account; this is when the last one was accepted.
ALTER TABLE garmin_connections ADD COLUMN last_mcp_sync_at TIMESTAMPTZ;

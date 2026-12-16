-- Who set the Custom HR Zones: the runner on the web (user) or an assistant over MCP (ai, with a reason).
ALTER TABLE user_hr_zones
    ADD COLUMN set_by TEXT NOT NULL DEFAULT 'user' CHECK (set_by IN ('user', 'ai')),
    ADD COLUMN reason TEXT CHECK (char_length(reason) <= 500),
    ADD CONSTRAINT user_hr_zones_ai_needs_reason CHECK (set_by <> 'ai' OR reason IS NOT NULL);

-- Additive: existing usage rows, plans, account IDs, and submissions are unchanged.
CREATE TABLE IF NOT EXISTS fenlo_generation_budget (
  period DATE PRIMARY KEY,
  count INTEGER NOT NULL CHECK (count >= 0)
);

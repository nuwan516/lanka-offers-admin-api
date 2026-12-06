-- Migration 012: In-app customer feedback responses (vote drawer questionnaire).
-- Public API may INSERT only; admin reads via privileged connection.

CREATE TABLE IF NOT EXISTS consumer_feedback_responses (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  answers     JSONB NOT NULL,
  source      TEXT,
  locale      TEXT,
  user_agent  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT consumer_feedback_answers_object CHECK (jsonb_typeof(answers) = 'object')
);

CREATE INDEX IF NOT EXISTS idx_consumer_feedback_created
  ON consumer_feedback_responses (created_at DESC);

-- Keep prompt copy focused on feedback (not Play Store).
UPDATE submit_offer_prompt_config
SET
  title = 'Help us improve Lanka Offers',
  body = 'Answer a few quick questions — your feedback shapes what we build next.',
  cta_text = 'Share feedback',
  cta_url = '',
  updated_at = NOW()
WHERE id = 'default';

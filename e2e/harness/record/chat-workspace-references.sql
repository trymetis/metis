PRAGMA foreign_keys=OFF;
BEGIN;
INSERT INTO "ai_usage" ("id","user_id","workspace_id","feature","provider","model","input_tokens","output_tokens","total_tokens","cache_read_tokens","cache_write_tokens","reasoning_tokens","steps","finish_reason","run_id","created_at") VALUES ('943fbc4a-b045-4ec8-8619-83d360218bd9','f0c4be98-b2fd-59d7-b11e-c921e7d22615','39e2a274-68d1-5615-b91e-ed3087e0400f','workspace-chat','openai-compatible','metis/demo',26026,1497,27523,0,0,0,4,'stop','3d6ca3d3-45fd-4b04-952d-2d76849a3b06',1797067737466);
COMMIT;

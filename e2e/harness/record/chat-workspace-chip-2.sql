PRAGMA foreign_keys=OFF;
BEGIN;
INSERT INTO "ai_usage" ("id","user_id","workspace_id","feature","provider","model","input_tokens","output_tokens","total_tokens","cache_read_tokens","cache_write_tokens","reasoning_tokens","steps","finish_reason","run_id","created_at") VALUES ('236d986c-11b8-4a8a-b9dc-b408a3fbdd45','f0c4be98-b2fd-59d7-b11e-c921e7d22615','39e2a274-68d1-5615-b91e-ed3087e0400f','workspace-chat','openai-compatible','metis/demo',160641,6115,166756,0,0,0,9,'stop','d8fc194b-9fe5-4525-9c86-da2941648ed6',1796984083971);
COMMIT;

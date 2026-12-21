import { schemaMigration } from "@/db/migrations";

export default schemaMigration("0018_time_format", [
  "ALTER TABLE `user_prefs` ADD `time_format` text DEFAULT 'auto' NOT NULL",
]);

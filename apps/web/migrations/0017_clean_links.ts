import { schemaMigration } from "@/db/migrations";

export default schemaMigration("0017_clean_links", [
  "ALTER TABLE `user_prefs` RENAME COLUMN `mail_clean_links` TO `clean_links`",
]);

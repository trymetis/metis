import { schemaMigration } from "@/db/migrations";

export default schemaMigration("0014_workflow_spool", [
  "ALTER TABLE `workflow_tick` ADD `spool_state` text",
]);

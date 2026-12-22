import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { getAppUser, isWorkspaceUser } from "@/auth/session";
import { workspaceCalendarSlugs } from "@/calendar/session";
import { AttachResourceCard } from "@/components/attach-resource-card";
import { ALL_CALENDARS_SLUG } from "@/workspace/path";

import { OpenLast } from "../_components/open-last";

export default async function CalendarIndexPage({ params }: PageProps<"/w/[slug]/c">) {
  const { slug } = await params;
  const appUser = await getAppUser(await headers(), slug);
  if (!appUser) redirect("/");
  if (!isWorkspaceUser(appUser)) redirect("/");

  const slugs = await workspaceCalendarSlugs(appUser.workspaceId);
  if (slugs.length > 0) {
    return (
      <OpenLast
        section="calendar"
        slugs={[ALL_CALENDARS_SLUG, ...slugs]}
        fallback={ALL_CALENDARS_SLUG}
      />
    );
  }

  return <AttachResourceCard resource="calendar" workspaceSlug={slug} />;
}

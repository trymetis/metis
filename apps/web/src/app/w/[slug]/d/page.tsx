import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { getAppUser, isWorkspaceUser } from "@/auth/session";
import { AttachResourceCard } from "@/components/attach-resource-card";
import { workspaceDriveSlugs } from "@/drive/session";
import { ALL_DRIVES_SLUG } from "@/workspace/path";

import { OpenLast } from "../_components/open-last";

export default async function DriveIndexPage({ params }: PageProps<"/w/[slug]/d">) {
  const { slug } = await params;
  const appUser = await getAppUser(await headers(), slug);
  if (!appUser) redirect("/");
  if (!appUser.twoFactorEnabled) redirect("/2fa/setup");
  if (!isWorkspaceUser(appUser)) redirect("/");

  const slugs = await workspaceDriveSlugs(appUser.workspaceId);
  const first = slugs[0];
  if (first) {
    return <OpenLast section="drive" slugs={[ALL_DRIVES_SLUG, ...slugs]} fallback={first} />;
  }

  return <AttachResourceCard resource="drive" workspaceSlug={slug} />;
}

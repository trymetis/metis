"use client";

import { useQuery } from "@tanstack/react-query";
import {
  BookUser,
  Download,
  Globe,
  Mail,
  MapPin,
  Phone,
  StickyNote,
  UserPlus,
  UserRound,
} from "lucide-react";
import { useRouter } from "next/navigation";

import { downloadVcard } from "@/components/contacts/download-vcard";
import { matchHref, useSaveContact } from "@/components/contacts/use-save-contact";
import { PersonAvatar } from "@/components/person-avatar";
import { emptyDraft } from "@/contacts/fields";
import { useWorkspaceSlug } from "@/hooks/use-workspace-path";
import { rpc } from "@/lib/orpc";
import { route } from "@/lib/route";
import type { SummaryCardProps } from "@/mail/summary-catalog";
import type { ContactDraft } from "@/server/schema";

import {
  CardAction,
  CardLink,
  CardShell,
  CopyButton,
  Detail,
  Details,
  Title,
  CompactOptional,
  CompactShell,
} from "./card-parts";
import { directionsUrl, hostOf } from "./format";

type ContactProps = SummaryCardProps<"Contact">;

function toDraft(props: ContactProps): ContactDraft {
  return {
    ...emptyDraft(),
    name: { display: props.name },
    ...(props.organization ? { organization: props.organization } : {}),
    ...(props.title ? { title: props.title } : {}),
    emails: props.emails.map((value, index) => ({
      value,
      ...(index === 0 ? { primary: true } : {}),
    })),
    phones: props.phones.map((value) => ({ value })),
    addresses: props.addresses.map((street) => ({ street })),
    urls: props.websiteUrl ? [{ value: props.websiteUrl }] : [],
    ...(props.note ? { notes: props.note } : {}),
  };
}

function ContactActions({ props }: { props: ContactProps }) {
  const router = useRouter();
  const workspaceSlug = useWorkspaceSlug();
  const saveContact = useSaveContact();
  const emails = props.emails.map((e) => e.trim().toLowerCase()).filter(Boolean);
  const lookup = useQuery({
    ...rpc.contacts.lookup.queryOptions({ input: { workspaceSlug, emails } }),
    enabled: emails.length > 0,
    staleTime: 60_000,
  });
  const saved = lookup.data?.matches[0];
  return (
    <>
      {saved ? (
        <CardAction
          intent="primary"
          icon={BookUser}
          onClick={() => router.push(route(matchHref(workspaceSlug, saved)))}
        >
          Open contact
        </CardAction>
      ) : (
        <CardAction
          intent="primary"
          icon={UserPlus}
          onClick={() => saveContact.save(toDraft(props))}
        >
          Save contact
        </CardAction>
      )}
      <CardAction
        icon={Download}
        iconOnly
        onClick={() => downloadVcard(toDraft(props), crypto.randomUUID())}
      >
        Download contact card
      </CardAction>
      {saveContact.dialog}
    </>
  );
}

export function ContactCard({ props }: { props: ContactProps }) {
  const role = [props.title, props.organization].filter(Boolean).join(" · ");
  const [email] = props.emails;
  const [phone] = props.phones;
  const directions = directionsUrl(props.addresses[0]);
  return (
    <CardShell icon={UserRound} label="Contact" aside={<ContactActions props={props} />}>
      <Title>{props.name}</Title>
      {role && <p className="text-[12px] text-muted-foreground">{role}</p>}
      <Details columns="two">
        {props.emails.length > 0 && (
          <Detail
            icon={Mail}
            label="Email"
            action={
              email && (
                <>
                  <CardLink href={`mailto:${email}`} icon={Mail} iconOnly>
                    Email
                  </CardLink>
                  <CopyButton text={email} label="Copy email" iconOnly />
                </>
              )
            }
          >
            {props.emails.join(", ")}
          </Detail>
        )}
        {props.phones.length > 0 && (
          <Detail
            icon={Phone}
            label="Phone"
            action={
              phone && (
                <CardLink href={`tel:${phone.replace(/[^\d+]/g, "")}`} icon={Phone} iconOnly>
                  Call
                </CardLink>
              )
            }
          >
            {props.phones.join(", ")}
          </Detail>
        )}
        {props.addresses.map((address, i) => (
          <Detail
            key={address}
            icon={MapPin}
            label="Address"
            wide
            action={
              i === 0 &&
              directions && (
                <CardLink href={directions} icon={MapPin} iconOnly>
                  Directions
                </CardLink>
              )
            }
          >
            {address}
          </Detail>
        ))}
        {props.websiteUrl && (
          <Detail
            icon={Globe}
            label="Website"
            action={
              <CardLink href={props.websiteUrl} icon={Globe} iconOnly>
                Website
              </CardLink>
            }
          >
            {hostOf(props.websiteUrl) ?? props.websiteUrl}
          </Detail>
        )}
        {props.note && (
          <Detail icon={StickyNote} label="Note" wide>
            {props.note}
          </Detail>
        )}
      </Details>
    </CardShell>
  );
}

export function ContactCompact({ props }: { props: ContactProps }) {
  const role = [props.title, props.organization].filter(Boolean).join(" · ");
  const [email] = props.emails;
  const [phone] = props.phones;
  return (
    <CompactShell>
      <PersonAvatar name={props.name} email={email ?? null} className="size-5.5 text-[9px]" />
      <span className="min-w-0 truncate font-medium">{props.name}</span>
      {role && (
        <CompactOptional from="xl">
          <span className="min-w-0 truncate text-[12px] text-faint">{role}</span>
        </CompactOptional>
      )}
      {email && (
        <CompactOptional from="sm">
          <span className="flex min-w-0 items-center gap-1 text-[12px] text-faint">
            <Mail aria-hidden className="size-3 shrink-0" />
            <span className="truncate">{email}</span>
          </span>
        </CompactOptional>
      )}
      {phone && (
        <CompactOptional from="xl">
          <span className="flex min-w-0 items-center gap-1 text-[12px] text-faint">
            <Phone aria-hidden className="size-3 shrink-0" />
            <span className="truncate">{phone}</span>
          </span>
        </CompactOptional>
      )}
      <span className="ml-auto flex shrink-0 items-center gap-1.5">
        <ContactActions props={props} />
      </span>
    </CompactShell>
  );
}

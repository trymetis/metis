import { MANIFEST, type Manifest, manifestSchema } from "../scripts/bucket.ts";

const BASE = "https://images.docs.trymetis.email";

let manifest: Promise<Manifest> | undefined;

function load(): Promise<Manifest> {
  manifest ??= fetch(`${BASE}/${MANIFEST}`).then(async (res) => {
    if (!res.ok) throw new Error(`[docs-shots] ${BASE}/${MANIFEST}: HTTP ${res.status}`);
    return manifestSchema.parse(await res.json());
  });
  return manifest;
}

export async function shotUrl(name: string): Promise<string> {
  const entry = (await load()).images[name];
  if (!entry) throw new Error(`[docs-shots] ${name} is not in ${BASE}/${MANIFEST}`);
  return `${BASE}/${entry.key}`;
}

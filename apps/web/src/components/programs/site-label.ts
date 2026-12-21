import { COMPANION_SITE_LABEL, type CompanionSite } from "@/lib/companion";

/** "master.dev" for a companion's site key. Plain module: usable from server and client code. */
export function siteLabel(site: string): string {
  return COMPANION_SITE_LABEL[site as CompanionSite] ?? site;
}

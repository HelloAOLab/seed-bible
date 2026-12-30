import type { ComponentChildren } from "preact";
import type { EmbedKind } from "./WebsiteEmbed";

const PICTURES: Record<EmbedKind, ComponentChildren> = {
  reader: (
    <>
      <rect x="3" y="3" width="50" height="30" rx="4" />
      <path d="M10 11h18M10 17h36M10 22h36M10 27h24" />
    </>
  ),
  card: (
    <>
      <rect x="7" y="3" width="42" height="30" rx="4" />
      <rect x="12" y="8" width="8" height="8" rx="2" fill="currentColor" />
      <path d="M24 10h18M24 15h13" />
      <path
        d="M7 22h42v7a4 4 0 0 1-4 4H11a4 4 0 0 1-4-4z"
        fill="currentColor"
      />
    </>
  ),
  badge: (
    <>
      <rect x="6" y="9" width="44" height="18" rx="4" fill="currentColor" />
      <path
        className="sb-website-embed-picture-knockout"
        d="M12 18h8M25 15.500h10M25 20.500h19"
      />
    </>
  ),
  icon: (
    <>
      <rect x="17" y="7" width="22" height="22" rx="5" fill="currentColor" />
      <path
        className="sb-website-embed-picture-knockout"
        d="M22 15h12M22 20h12M28 12v12"
      />
    </>
  ),
  text: (
    <>
      <path className="sb-website-embed-picture-faint" d="M8 13h40M36 20h12" />
      <path d="M8 20h24M8 24h24" />
    </>
  ),
};

/** A sketch of one kind of embed, for its tile. */
export function EmbedKindPicture({ kind }: { kind: EmbedKind }) {
  return (
    <svg
      className="sb-website-embed-picture"
      viewBox="0 0 56 36"
      aria-hidden="true"
    >
      {PICTURES[kind]}
    </svg>
  );
}

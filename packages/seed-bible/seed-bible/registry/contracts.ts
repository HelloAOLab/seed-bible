import type {
  RegistryListing,
  RegistryRelease,
} from "../managers/extensionRegistrySchema";

export const categories = [
  "study",
  "visual",
  "media",
  "tools",
  "games",
  "other",
] as const;
export interface Submission {
  key: string;
  owner: string;
  listing: Extract<RegistryListing, { kind: "hosted" }>;
  release: RegistryRelease;
  status: "pending" | "approved" | "rejected" | "withdrawn";
  submitted: string;
  feedback?: string;
}
export interface ReviewQueue {
  submissions: Submission[];
  listings: RegistryListing[];
  revision: number;
  hidden: string[];
}

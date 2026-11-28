/**
 * Types and static identity for the stats side of the card.
 * Every figure comes from GitHub at request time. No samples.
 */

export type SourceState = "live" | "missing" | "error";

export type Kpi = { label: string; value: string; note: string };
export type Repo = {
  name: string;
  url: string;
  language: string;
  stars: string;
  updated: string;
};

export type DashboardData = {
  AVATAR: string;
  HANDLE: string;
  ROLE: string;
  KPIS: readonly Kpi[];
  GITHUB: {
    commits: string;
    repositories: string;
    pullRequests: string;
    stars: string;
    followers: string;
    weeks: number;
  };
  CONTRIBUTIONS: number[];
  REPOSITORIES: readonly Repo[];
  SOURCES: { github: SourceState };
  MESSAGES: { github?: string };
};

export const STATS_IDENTITY = {
  AVATAR: "/Me.webp",
  ROLE: "Web developer and software engineer",
} as const;

/* Real project links. Icons are fetched automatically from each project's
   own site via the /api/favicon route — no local icon files needed. */
const getHostname = (url: string) => {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
};

export const PROJECTS = [
  { name: "RudeTurkey", url: "https://rudeturkey.pages.dev" },
  { name: "Hexagon Exchange", url: "https://hexagonexchange.pages.dev" },
  { name: "Nora of the Good Life", url: "https://noraofthegoodlife.pages.dev" },
  { name: "Hexanova Luxury", url: "https://hexanova-luxury.vercel.app/" },
].map((project) => ({
  ...project,
  icon: `/api/favicon?domain=${getHostname(project.url)}`,
}));
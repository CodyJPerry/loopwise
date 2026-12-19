export const DEPTH_COPY = {
  skim: {
    label: "Skim",
    blurb: "Core ideas only. About 5 to 10 concepts, one or two questions each.",
  },
  learn: {
    label: "Learn",
    blurb: "The full map. About 10 to 25 concepts, three to five activities each.",
  },
  master: {
    label: "Master",
    blurb:
      "Everything, edge cases included. Five or more activities per concept, plus spaced review.",
  },
} as const;

export type DepthKey = keyof typeof DEPTH_COPY;
export const DEPTH_KEYS = Object.keys(DEPTH_COPY) as DepthKey[];

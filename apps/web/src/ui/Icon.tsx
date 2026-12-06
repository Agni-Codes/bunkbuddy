const paths = {
  book: "M4 4h6l2 2 2-2h6v15h-6l-2 2-2-2H4V4m8 2v15",
  panel: "M3 4h18v16H3V4m6 0v16m-3-9h0",
  chevron: "m9 6 6 6-6 6",
  down: "m6 9 6 6 6-6",
  sun: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8m0-6v2m0 16v2M2 12h2m16 0h2M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2",
  moon: "M20 15A9 9 0 0 1 9 4a9 9 0 1 0 11 11",
  trend: "m3 16 6-6 4 4 8-10m-6 0h6v6",
  menu: "M4 6h16M4 12h16M4 18h16",
  filter: "M4 7h16M7 12h10m-7 5h4",
  home: "m3 10 9-7 9 7M5 9v11h5v-6h4v6h5V9",
  attendance:
    "M8 3v4m8-4v4M4 10h16M5 5h14a1 1 0 0 1 1 1v14H4V6a1 1 0 0 1 1-1m3 10 3 3 5-6",
  marks: "M5 20V10h4v10m2 0V4h4v16m2 0v-7h4v7",
  planner:
    "M12 3v4m0 10v4M3 12h4m10 0h4M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10m0 3v2l2 2",
  settings:
    "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M9 3h6l1 3 3 1 2 5-2 5-3 1-1 3H9l-1-3-3-1-2-5 2-5 3-1 1-3",
  search: "m16 16 5 5M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14",
  sparkles: "m12 2 3 7 7 3-7 3-3 7-3-7-7-3 7-3 3-7",
  upload: "M12 16V3m-5 5 5-5 5 5M4 14v6h16v-6",
  check: "m5 12 4 4L19 6",
  clock: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18m0 4v5l3 2",
  close: "m6 6 12 12M6 18 18 6",
  warning: "m12 3 10 18H2L12 3m0 6v5m0 3v1",
};

export type IconName = keyof typeof paths;
export function Icon({ name }: { name: IconName }) {
  return (
    <svg
      aria-hidden="true"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}

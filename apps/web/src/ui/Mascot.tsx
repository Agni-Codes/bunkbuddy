export type MascotState = "calm" | "smug" | "nervous" | "panic" | "cheer";
export function Mascot({ state = "calm" }: { state?: MascotState }) {
  const expressions = {
    calm: { eyes: "M34 48h1m30 0h1", mouth: "M43 58q7 7 14 0" },
    smug: { eyes: "m30 47 8 2m24 0 8-2", mouth: "M43 58q9 7 17-3" },
    nervous: { eyes: "m31 46 6 3m26 0 6-3", mouth: "m44 61 5-3 7 3" },
    panic: {
      eyes: "m30 44 8 8m-8 0 8-8m24 0 8 8m-8 0 8-8",
      mouth: "M45 62a5 6 0 1 0 10 0 5 6 0 0 0-10 0",
    },
    cheer: { eyes: "m30 49 5-5 5 5m20 0 5-5 5 5", mouth: "M42 57q8 18 16 0Z" },
  };
  return (
    <svg
      className="mascot"
      viewBox="0 0 100 100"
      role="img"
      aria-label={`Original BunkBuddy mascot, ${state}`}
    >
      <path
        d="M50 9c9-10 22-1 21 10 16-2 23 13 15 24 13 10 7 27-6 29 3 16-12 25-24 17-10 10-27 5-29-8-16 2-25-13-17-25C0 45 6 29 20 28 19 13 37 3 50 9Z"
        fill="var(--pink)"
      />
      <ellipse cx="50" cy="53" rx="31" ry="28" fill="#ffe6f0" />
      <path
        d={expressions[state].eyes}
        stroke="#211c18"
        strokeWidth="4"
        strokeLinecap="round"
        fill="none"
      />
      <path
        d={expressions[state].mouth}
        stroke="#211c18"
        strokeWidth="2.5"
        strokeLinecap="round"
        fill="none"
      />
      <ellipse cx="29" cy="56" rx="5" ry="3" fill="#f2a3ba" />
      <ellipse cx="71" cy="56" rx="5" ry="3" fill="#f2a3ba" />
    </svg>
  );
}

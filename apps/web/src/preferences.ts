export interface Preferences {
  theme: "light" | "dark";
  animation: "full" | "reduced" | "off";
  anime: "light" | "full" | "off";
}
export const defaultPreferences: Preferences = {
  theme: "light",
  animation: "full",
  anime: "light",
};
export function readPreferences(): Preferences {
  try {
    const saved = JSON.parse(
      localStorage.getItem("bunkbuddy.appearance") ?? "null",
    );
    return {
      theme: saved?.theme === "dark" ? "dark" : "light",
      animation: ["reduced", "off"].includes(saved?.animation)
        ? saved.animation
        : "full",
      anime: ["full", "off"].includes(saved?.anime) ? saved.anime : "light",
    };
  } catch {
    return { ...defaultPreferences };
  }
}

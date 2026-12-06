export interface Preferences {
  theme: "light" | "dark";
  animation: "full" | "reduced" | "off";
  sidebarCollapsed: boolean;
}
export const defaultPreferences: Preferences = {
  theme: "light",
  animation: "full",
  sidebarCollapsed: false,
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
      sidebarCollapsed: saved?.sidebarCollapsed === true,
    };
  } catch {
    return { ...defaultPreferences };
  }
}

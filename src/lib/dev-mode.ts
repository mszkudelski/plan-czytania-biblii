// Decide once, before routing can change the URL. Invite and recovery links always use the normal app.
export const devProfilesOpen = import.meta.env.VITE_DEV_PROFILES === true && location.pathname === "/" &&
  !location.hash && new URLSearchParams(location.search).get("demo") === "1";

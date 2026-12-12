import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import SimpleApp from "./SimpleApp";
import { readOAuthReturn } from "./Account";
import "./simple.css";
import { devProfilesOpen } from "./lib/dev-mode";
import { captureAppException, startAnalytics } from "./lib/analytics";
import { reactErrorHandlers } from "./lib/error-tracking";

const callback = readOAuthReturn();
const Demo = devProfilesOpen
  ? lazy(() => import("./DevProfiles")) : null;
if (!Demo) void startAnalytics();

if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register("/sw.js").catch((error: unknown) => {
      console.error("Nie udało się uruchomić trybu offline aplikacji.", error);
    });
  });
}

createRoot(document.getElementById("root")!, reactErrorHandlers(captureAppException)).render(
  <StrictMode>
    {Demo ? <Suspense fallback={<p role="status">Otwieranie panelu…</p>}><Demo /></Suspense>
      : <SimpleApp callback={callback} />}
  </StrictMode>,
);

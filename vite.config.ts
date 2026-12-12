import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  define: {
    "import.meta.env.VITE_DEV_PROFILES": JSON.stringify(process.env.BRANCH === "develop" && process.env.CONTEXT === "branch-deploy"),
    "import.meta.env.VITE_UX_DEV": JSON.stringify(!process.env.VITEST && (process.env.BRANCH === "develop" || (!process.env.CONTEXT && process.env.NODE_ENV === "development"))),
    "import.meta.env.VITE_DEPLOY_CONTEXT": JSON.stringify(process.env.CONTEXT ?? "development"),
    "import.meta.env.VITE_APP_RELEASE": JSON.stringify(process.env.COMMIT_REF ?? process.env.GITHUB_SHA ?? "local"),
  },
});

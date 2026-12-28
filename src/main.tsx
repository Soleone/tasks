import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { APP_NAME } from "./backend/branding";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { TooltipProvider } from "@/components/soleone/tooltip/tooltip";
import { applyStoredFontSizeIncrease } from "./fontSize";
import { AppThemeProvider } from "./theme/userThemes";
import { isDesktopApp, runtimeKind } from "./platform/runtime";
import { revealScrollbarsWhileScrolling } from "./scrollbars";
import { installFrameMetrics } from "./frameMetrics";
import "./styles.css";

const quickCapture =
  isDesktopApp() && new URLSearchParams(location.search).get("window") === "quick-capture";
document.title = quickCapture ? "Tasks Quick Capture" : APP_NAME;

applyStoredFontSizeIncrease();
revealScrollbarsWhileScrolling();
installFrameMetrics();

async function mountWorkspace(): Promise<void> {
  // Loading before render avoids Suspense's 300 ms delay when revealing the first screen.
  const { default: Workspace } = await (quickCapture
    ? import("./QuickCapture")
    : runtimeKind() === "native"
      ? import("./DesktopWorkspace")
      : // A build-time constant, so other builds drop the web entry and everything in src/web.
        import.meta.env.VITE_HOSTED === "1"
        ? import("./web/WebWorkspace")
        : import("./WorkspaceSelection"));

  const workspace = (
    <TooltipProvider>
      <ErrorBoundary>
        <Workspace />
      </ErrorBoundary>
    </TooltipProvider>
  );

  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      {quickCapture ? workspace : <AppThemeProvider>{workspace}</AppThemeProvider>}
    </StrictMode>,
  );
}

void mountWorkspace();

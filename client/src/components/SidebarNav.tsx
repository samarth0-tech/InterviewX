"use client";

import { useEffect, useRef } from "react";

export type WorkspaceView = "new" | "studio" | "history" | "audio";

type NavSessionStatus =
  | "Idle"
  | "Requesting Mic"
  | "Connecting"
  | "Live"
  | "Ending"
  | "Ended"
  | "Error";

interface SidebarNavProps {
  activeView: WorkspaceView;
  onSelectView: (view: WorkspaceView) => void;
  isCollapsed: boolean;
  onToggleCollapse: () => void;
  isMobileOpen: boolean;
  onCloseMobile: () => void;
  menuButtonRef: React.RefObject<HTMLButtonElement | null>;
  sessionStatus: NavSessionStatus;
  modelLabel: string;
  isCameraActive: boolean;
}

interface NavItemConfig {
  id: WorkspaceView;
  label: string;
  icon: (className: string) => React.ReactNode;
}

const NAV_ITEMS: NavItemConfig[] = [
  {
    id: "new",
    label: "New Interview",
    icon: (cls) => (
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={cls}>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 8v8M8 12h8" />
      </svg>
    ),
  },
  {
    id: "studio",
    label: "Live Studio",
    icon: (cls) => (
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={cls}>
        <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
        <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
        <path d="M12 19v3" />
      </svg>
    ),
  },
  {
    id: "history",
    label: "Past Interviews",
    icon: (cls) => (
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={cls}>
        <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
        <path d="M3 3v5h5" />
        <path d="M12 7v5l3 2" />
      </svg>
    ),
  },
  {
    id: "audio",
    label: "Audio & Devices",
    icon: (cls) => (
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={cls}>
        <path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3" />
        <path d="M2 14h4M10 8h4M18 16h4" />
      </svg>
    ),
  },
];

export const WORKSPACE_LABELS: Record<WorkspaceView, string> = {
  new: "New Interview",
  studio: "Live Studio",
  history: "Past Interviews",
  audio: "Audio & Devices",
};

export default function SidebarNav({
  activeView,
  onSelectView,
  isCollapsed,
  onToggleCollapse,
  isMobileOpen,
  onCloseMobile,
  menuButtonRef,
  sessionStatus,
  modelLabel,
  isCameraActive,
}: SidebarNavProps) {
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const wasMobileOpenRef = useRef(false);

  // Mobile drawer accessibility: Escape to close, focus move + restore, body scroll lock
  useEffect(() => {
    if (!isMobileOpen) {
      if (wasMobileOpenRef.current) {
        wasMobileOpenRef.current = false;
        menuButtonRef.current?.focus();
      }
      return;
    }

    wasMobileOpenRef.current = true;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    queueMicrotask(() => {
      closeButtonRef.current?.focus();
    });

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onCloseMobile();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = prevOverflow;
    };
  }, [isMobileOpen, menuButtonRef, onCloseMobile]);

  const isLive = sessionStatus === "Live";

  const renderBrandHeader = (compact: boolean, showMobileClose: boolean) => (
    <div
      className={`flex h-14 shrink-0 items-center border-b border-zinc-800/80 ${
        compact ? "justify-center px-2" : "justify-between px-4"
      }`}
    >
      <div className="flex items-center gap-2.5 overflow-hidden">
        <span
          aria-hidden="true"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-emerald-500/35 bg-emerald-500/15 font-mono text-xs font-bold text-emerald-300"
        >
          IX
        </span>
        {!compact && (
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold tracking-tight text-white">
              InterviewX
            </p>
            <p className="truncate text-[10px] font-medium uppercase tracking-wider text-zinc-500">
              AI Interview Studio
            </p>
          </div>
        )}
      </div>

      {showMobileClose && (
        <button
          ref={closeButtonRef}
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation menu"
          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900 text-zinc-300 hover:bg-zinc-800 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-4 w-4">
            <path d="M18 6 6 18M6 6l12 12" />
          </svg>
        </button>
      )}
    </div>
  );

  const renderNavLinks = (compact: boolean, closeOnSelect: boolean) => (
    <nav aria-label="Workspace navigation" className="flex-1 space-y-1 p-3">
      {NAV_ITEMS.map((item) => {
        const isActive = activeView === item.id;
        const showLiveDot = item.id === "studio" && isLive;
        return (
          <button
            key={item.id}
            type="button"
            aria-current={isActive ? "page" : undefined}
            aria-label={compact ? item.label : undefined}
            title={compact ? item.label : undefined}
            onClick={() => {
              onSelectView(item.id);
              if (closeOnSelect) onCloseMobile();
            }}
            className={`group flex w-full items-center rounded-lg border text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 motion-reduce:transition-none ${
              compact ? "justify-center px-0 py-2.5" : "gap-3 px-3 py-2"
            } ${
              isActive
                ? "border-emerald-500/35 bg-emerald-500/12 text-emerald-200"
                : "border-transparent text-zinc-400 hover:border-zinc-800 hover:bg-zinc-900/90 hover:text-zinc-100"
            }`}
          >
            <span className="relative shrink-0">
              {item.icon("h-[18px] w-[18px]")}
              {showLiveDot && compact && (
                <span
                  aria-hidden="true"
                  className="absolute -right-0.5 -top-0.5 h-2 w-2 animate-pulse rounded-full bg-emerald-400 ring-2 ring-[#0c0c0f] motion-reduce:animate-none"
                />
              )}
            </span>
            {!compact && (
              <>
                <span className="truncate">{item.label}</span>
                {showLiveDot && (
                  <span
                    aria-hidden="true"
                    className="ml-auto h-2 w-2 shrink-0 animate-pulse rounded-full bg-emerald-400 motion-reduce:animate-none"
                  />
                )}
              </>
            )}
          </button>
        );
      })}
    </nav>
  );

  const renderBottomCard = (compact: boolean, closeOnSelect: boolean) => (
    <div className="shrink-0 space-y-2 border-t border-zinc-800/80 p-3">
      {isCameraActive && (
        <button
          type="button"
          onClick={() => {
            onSelectView("studio");
            if (closeOnSelect) onCloseMobile();
          }}
          title="Camera On • Local Only — click to return to Live Studio"
          aria-label="Camera On, Local Only. Return to Live Studio"
          className={`flex w-full items-center rounded-lg border border-amber-500/35 bg-amber-500/12 text-amber-200 transition-colors hover:bg-amber-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
            compact ? "justify-center p-2" : "gap-2 px-2.5 py-2 text-left text-xs"
          }`}
        >
          <span
            aria-hidden="true"
            className="h-2 w-2 shrink-0 rounded-full bg-amber-400"
          />
          {!compact && (
            <span className="truncate font-medium">Camera On • Local Only</span>
          )}
        </button>
      )}

      {compact ? (
        <div
          title={`Model: ${modelLabel} · Local camera only`}
          className="flex items-center justify-center rounded-lg border border-zinc-800/80 bg-zinc-900/60 p-2 text-zinc-400"
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-4 w-4">
            <rect x="4" y="4" width="16" height="16" rx="3" />
            <path d="M9 9h6v6H9z" />
          </svg>
        </div>
      ) : (
        <div className="rounded-lg border border-zinc-800/80 bg-zinc-900/50 px-3 py-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
              Live Model
            </span>
            <span className="truncate font-mono text-[11px] text-zinc-200">
              {modelLabel}
            </span>
          </div>
          <p className="mt-1 text-[11px] text-zinc-500">Local camera only</p>
        </div>
      )}
    </div>
  );

  return (
    <>
      {/* Desktop collapsible sidebar */}
      <aside
        aria-label="Sidebar"
        className={`sticky top-0 hidden h-screen shrink-0 flex-col border-r border-zinc-800/80 bg-[#0c0c0f] transition-[width] duration-200 motion-reduce:transition-none lg:flex ${
          isCollapsed ? "w-16" : "w-60"
        }`}
      >
        {renderBrandHeader(isCollapsed, false)}
        {renderNavLinks(isCollapsed, false)}
        {renderBottomCard(isCollapsed, false)}
        <div className="border-t border-zinc-800/80 p-2">
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-expanded={!isCollapsed}
            aria-label={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            className="flex w-full items-center justify-center rounded-lg border border-transparent py-1.5 text-zinc-400 transition-colors hover:border-zinc-800 hover:bg-zinc-900 hover:text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              className={`h-4 w-4 transition-transform motion-reduce:transition-none ${
                isCollapsed ? "rotate-180" : ""
              }`}
            >
              <path d="M15 18l-6-6 6-6" />
            </svg>
          </button>
        </div>
      </aside>

      {/* Mobile slide-out drawer */}
      {isMobileOpen && (
        <div
          id="mobile-nav-drawer"
          className="fixed inset-0 z-50 flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Workspace navigation drawer"
        >
          <div
            aria-hidden="true"
            onClick={onCloseMobile}
            className="fixed inset-0 bg-black/70 backdrop-blur-[1px]"
          />
          <aside className="relative z-10 flex h-full w-64 max-w-[82vw] flex-col border-r border-zinc-800 bg-[#0c0c0f] shadow-2xl">
            {renderBrandHeader(false, true)}
            {renderNavLinks(false, true)}
            {renderBottomCard(false, true)}
          </aside>
        </div>
      )}
    </>
  );
}

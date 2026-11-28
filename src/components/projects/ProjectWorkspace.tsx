"use client";

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { useChat } from "@ai-sdk/react";
import {
  DefaultChatTransport,
  lastAssistantMessageIsCompleteWithApprovalResponses,
  lastAssistantMessageIsCompleteWithToolCalls,
} from "ai";
import type { ChatUIMessage } from "@/app/api/chat/route";
import type { StoredProject, StoredProjectSession } from "@/lib/project-service";
import { ProjectTrustBanner } from "./ProjectTrustBanner";
import { ProjectFileTree } from "./ProjectFileTree";
import { ChatMessageRow } from "@/components/chat/ChatMessageRow";
import {
  Conversation,
  ConversationContent,
  ConversationEmptyState,
  ConversationScrollButton,
} from "@/components/ai-elements/conversation";
import {
  PromptInput,
  PromptInputBody,
  PromptInputFooter,
  PromptInputSubmit,
  PromptInputTextarea,
  PromptInputTools,
} from "@/components/ai-elements/prompt-input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Spinner } from "@/components/ui/spinner";
import {
  ModelSelector,
  ModelSelectorContent,
  ModelSelectorEmpty,
  ModelSelectorGroup,
  ModelSelectorInput,
  ModelSelectorItem,
  ModelSelectorList,
  ModelSelectorName,
  ModelSelectorTrigger,
} from "@/components/ai-elements/model-selector";
import { useRegisteredModels, getDefaultModelRef } from "@/hooks/use-registered-models";
import { encodeModelRef } from "@/lib/settings.client";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  ArrowLeft,
  Plus,
  Trash,
  Folder,
  SidebarSimple,
  ShieldCheck,
  ShieldSlash,
  ChatCircleText,
  Clock,
  WarningCircle,
  GearSix,
  Cpu,
  CaretUpDown,
  Check,
  X,
} from "@phosphor-icons/react";
import { formatRelativeTime } from "@/lib/relative-time";
import { cn, parseErrorResponse } from "@/lib/utils";

export interface ProjectWorkspaceProps {
  project: StoredProject;
  onBack: () => void;
  onProjectUpdated: (project: StoredProject) => void;
}

export function ProjectWorkspace({
  project,
  onBack,
  onProjectUpdated,
}: ProjectWorkspaceProps) {
  const [sessions, setSessions] = useState<StoredProjectSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [loadingSessions, setLoadingSessions] = useState(true);
  const [sessionsError, setSessionsError] = useState<string | null>(null);
  const [isCreatingSession, setIsCreatingSession] = useState(false);
  const [fileTreeOpen, setFileTreeOpen] = useState(true);
  const [mobileSessionsOpen, setMobileSessionsOpen] = useState(false);
  const [mobileFileTreeOpen, setMobileFileTreeOpen] = useState(false);
  const [input, setInput] = useState("");

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [editName, setEditName] = useState(project.name);
  const [editDesc, setEditDesc] = useState(project.description || "");
  const [editInstructions, setEditInstructions] = useState(
    project.customInstructions || ""
  );
  const [savingSettings, setSavingSettings] = useState(false);

  // Spec §7.2: the composer carries a model picker. The effective model is
  // the user's explicit choice, falling back to the registry's configured
  // default. Derived rather than stored so the default is picked up without a
  // cascading setState-in-effect once the registry hydrates.
  const { groups, loading: modelsLoading } = useRegisteredModels();
  const [selectedModel, setSelectedModel] = useState<string | null>(null);
  const model = selectedModel ?? getDefaultModelRef();

  const activeModelLabel = useMemo(() => {
    if (!model) return "Default model";
    for (const group of groups) {
      const found = group.models.find(
        (m) => encodeModelRef(group.providerId, m.modelId) === model
      );
      if (found) return found.displayName;
    }
    return "Default model";
  }, [model, groups]);

  const handleOpenSettings = () => {
    setEditName(project.name);
    setEditDesc(project.description || "");
    setEditInstructions(project.customInstructions || "");
    setSettingsOpen(true);
  };

  const handleSaveSettings = async () => {
    if (!editName.trim()) return;
    setSavingSettings(true);
    try {
      const res = await fetch(`/api/projects/${project.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: editName.trim(),
          description: editDesc.trim() || null,
          customInstructions: editInstructions.trim() || null,
        }),
      });
      if (!res.ok) {
        throw new Error(await parseErrorResponse(res, "Failed to update project"));
      }
      const updated = (await res.json()) as StoredProject;
      onProjectUpdated(updated);
      setSettingsOpen(false);
    } catch (err: unknown) {
      console.error("Failed to save project settings:", err);
    } finally {
      setSavingSettings(false);
    }
  };

  const sessionsRef = useRef(sessions);
  // Session id of the send currently in flight, captured at send time. It tags
  // the finished transcript with the session it belonged to (see `onFinish`)
  // and protects optimistic/local messages from stale server snapshots.
  const sendSessionIdRef = useRef<string | null>(null);
  // Monotonic token bumped on every `activeSessionId` change, so a superseded
  // session-details request can be discarded when it resolves.
  const sessionLoadTokenRef = useRef(0);
  // Guards the empty-list auto-create so it runs at most once per project
  // mount. React StrictMode (on by default in the App Router) double-invokes
  // the mount effect; without this both runs would POST a session.
  const autoCreateGuardRef = useRef<string | null>(null);
  // Latest locally held messages, readable from async callbacks without
  // re-subscribing the session-load effect.
  const localMessagesRef = useRef<ChatUIMessage[]>([]);

  useEffect(() => {
    sessionsRef.current = sessions;
  }, [sessions]);

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) ?? null,
    [sessions, activeSessionId]
  );

  const customTransport = useMemo(
    () =>
      new DefaultChatTransport({
        api: "/api/projects/chat",
        body: {
          projectId: project.id,
          sessionId: activeSessionId,
        },
      }),
    [project.id, activeSessionId]
  );

  const {
    messages,
    sendMessage,
    setMessages,
    status,
    stop,
    resumeStream,
    error: chatError,
    regenerate,
    addToolApprovalResponse,
  } = useChat<ChatUIMessage>({
    // `id` is load-bearing: `@ai-sdk/react` recreates the underlying Chat
    // instance whenever `id` changes (see `shouldRecreateChat` in its dist).
    // That recreation is what resets the per-session *instance* state that
    // `setMessages` does not cover — `status`, `error`, and any in-flight
    // stream's write target. Without it, switching sessions mid-stream leaves
    // the old stream writing into the new session's canvas (rendering its
    // reply, keeping the composer disabled) and leaves a failed send's error
    // banner pinned across sessions.
    //
    // This is safe for the on-demand first message (create session, then send)
    // because `handleSubmit` routes the send through `sendMessageRef`, which
    // always points at the `sendMessage` of the live instance after the flip.
    id: activeSessionId ?? undefined,
    transport: customTransport,
    // Resumable streams: on mount, GET /api/projects/chat/[sessionId]/stream to
    // re-attach to a still-running generation. The server publishes its SSE
    // stream (see consumeSseStream in the route), so a tab switch, reload, or
    // backgrounded browser can pick the run back up instead of it appearing
    // dead and a later send being refused with 409 "already in progress".
    //
    // Only meaningful once a session exists: with no id the SDK would build a
    // URL with no session and the lookup would 204 forever.
    resume: Boolean(activeSessionId),
    sendAutomaticallyWhen: (chatState) =>
      lastAssistantMessageIsCompleteWithToolCalls(chatState) ||
      lastAssistantMessageIsCompleteWithApprovalResponses(chatState),
    onFinish: ({ messages: finishedMessages }) => {
      // The stream belongs to the session that was active when it was sent —
      // not necessarily the one active now. Writing to
      // `activeSessionIdRef.current` here would leak one session's transcript
      // into another if the user switched sessions mid-stream.
      //
      // A session switch aborts the outgoing stream (see the abort-on-switch
      // effect) and leaves this marker pinned to the outgoing session, so the
      // aborted stream's `onFinish` — which runs in the microtask drain of that
      // abort, before any later user send — still attributes correctly.
      const finishedSessionId = sendSessionIdRef.current;
      sendSessionIdRef.current = null;
      if (!finishedSessionId) return;
      setSessions((prev) =>
        prev.map((s) =>
          s.id === finishedSessionId
            ? { ...s, messages: finishedMessages, updatedAt: Date.now() }
            : s
        )
      );
    },
  });

  useEffect(() => {
    localMessagesRef.current = messages;
  }, [messages]);

  // Latest-ref pattern: `handleSubmit` must always call the `sendMessage` from
  // the *current* hook render, not the one captured when its closure was
  // created. If the transport (or any option) changes mid-flight, the hook
  // re-renders with a new `sendMessage` bound to the live Chat instance; going
  // through this ref guarantees the send targets that live instance.
  const sendMessageRef = useRef(sendMessage);
  useEffect(() => {
    sendMessageRef.current = sendMessage;
  }, [sendMessage]);

  // `stop` of the *live* hook render, readable from async callbacks. Needed for
  // the same reason as `sendMessageRef`: the on-demand create flips `id`, which
  // swaps the Chat instance mid-submit, and only the post-flip instance can own
  // the stream we are about to start.
  const latestStopRef = useRef(stop);
  useEffect(() => {
    latestStopRef.current = stop;
  }, [stop]);

  // The Chat instance that owns the stream currently in flight, captured when
  // the send starts (see `handleSubmit`). It must NOT be a plain "latest render"
  // ref: switching sessions changes `id`, and `@ai-sdk/react` swaps in a fresh
  // Chat instance during the very render that commits the new session
  // (`shouldRecreateChat`). By the time a switch effect runs, the latest `stop`
  // already belongs to the new, idle instance, and calling it leaves the
  // outgoing stream running (verified empirically). Remembering the outgoing
  // instance's `stop` is what actually aborts it. The session id is kept
  // alongside it so the switch effect aborts only a stream that belongs to the
  // session being left.
  const inFlightStopRef = useRef<{
    sessionId: string;
    stop: () => void;
  } | null>(null);

  // Abort the outgoing stream when the active session changes, so a stream can
  // never outlive the session it belongs to. This is the direct remedy for
  // cross-session contamination: with two streams able to run concurrently, the
  // single in-flight session marker is overwritten by the second send, and the
  // first stream's `onFinish` then caches its transcript under the wrong
  // session (and that transcript is replayed on the other session's canvas and
  // POSTed as its history).
  //
  // An abort-on-switch effect is preferred over a per-send closure for
  // `onFinish` attribution because it also fixes the *rendering* and *history*
  // symptoms, which correct attribution alone cannot: the leaked stream keeps
  // writing into the transcript that the other session then renders and sends.
  const abortInFlightStream = useCallback((sessionId: string) => {
    const inFlight = inFlightStopRef.current;
    if (!inFlight || inFlight.sessionId !== sessionId) return;
    inFlightStopRef.current = null;
    inFlight.stop();
  }, []);

  const previousSessionIdRef = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    const previous = previousSessionIdRef.current;
    previousSessionIdRef.current = activeSessionId;
    // No previous session to leave (initial mount, or the null→session flip of
    // an on-demand create) — no stream can be in flight for it yet.
    if (previous == null) return;
    if (previous === activeSessionId) return;
    abortInFlightStream(previous);
  }, [activeSessionId, abortInFlightStream]);

  const isGenerating = status === "submitted" || status === "streaming";

  // Re-attach to a still-running generation when the tab becomes visible again.
  //
  // The `resume` option alone is not enough: `@ai-sdk/react` calls
  // `resumeStream()` from an effect keyed on `resume` (dist/index.js:423), so it
  // fires once on mount. A tab switch does not remount this component and
  // `resume` does not change, so nothing re-attached on return — the client then
  // re-rendered from its last known messages, `sendAutomaticallyWhen` saw a
  // completed tool step, and POSTed a NEW turn while the original run was still
  // going server-side. The route correctly answered 409 "Session stream is
  // already in progress", which the user saw as the run being stuck.
  //
  // Resuming instead of sending is the correct recovery: the server already
  // published this stream to the registry, so re-attaching continues the same
  // run rather than racing it.
  const resumeStreamRef = useRef(resumeStream);
  useEffect(() => {
    resumeStreamRef.current = resumeStream;
  }, [resumeStream]);

  const currentSessionIdRef = useRef(activeSessionId);
  useEffect(() => {
    currentSessionIdRef.current = activeSessionId;
  }, [activeSessionId]);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const handleVisibility = () => {
      if (document.visibilityState !== "visible") return;
      // Only meaningful with a session: the resume URL is derived from it.
      if (!currentSessionIdRef.current) return;
      // `resumeStream` is a no-op when nothing is running (the endpoint
      // answers 204), so this is safe to call unconditionally on focus.
      void resumeStreamRef.current().catch(() => undefined);
    };
    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("focus", handleVisibility);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("focus", handleVisibility);
    };
  }, []);


  // NOTE: caching the finished transcript is handled entirely by `onFinish`,
  // which knows which session the stream belonged to. A separate
  // `status`-transition effect would write to whichever session is active when
  // the stream ends, so it is deliberately not used here.

  const createSession = useCallback(
    async (title?: string) => {
      try {
        setIsCreatingSession(true);
        const resolvedTitle =
          typeof title === "string" && title.trim()
            ? title.trim()
            : `Session ${sessionsRef.current.length + 1}`;
        const res = await fetch(`/api/projects/${project.id}/sessions`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title: resolvedTitle }),
        });
        if (!res.ok) {
          throw new Error(await parseErrorResponse(res, "Failed to create new session"));
        }
        const newSession = (await res.json()) as StoredProjectSession;
        if (
          !newSession ||
          typeof newSession !== "object" ||
          Array.isArray(newSession) ||
          !newSession.id
        ) {
          return null;
        }
        setSessions((prev) => {
          if (prev.some((s) => s.id === newSession.id)) return prev;
          return [newSession, ...prev];
        });
        setActiveSessionId(newSession.id);
        setMessages([]);
        return newSession;
      } catch (err: unknown) {
        console.error("Failed to create session", err);
        return null;
      } finally {
        setIsCreatingSession(false);
      }
    },
    [project.id, setMessages]
  );

  const handleCreateSessionClick = useCallback(() => {
    void createSession();
  }, [createSession]);

  // Fetch sessions for this project
  const fetchSessions = useCallback(async () => {
    setLoadingSessions(true);
    setSessionsError(null);
    try {
      const res = await fetch(`/api/projects/${project.id}/sessions`);
      if (!res.ok) {
        throw new Error(await parseErrorResponse(res, "Failed to load project sessions"));
      }
      const data = (await res.json()) as StoredProjectSession[];
      const sessionList = Array.isArray(data) ? data : [];

      if (sessionList.length === 0) {
        // Auto-create initial session when project has zero sessions. Guarded
        // so a double-invoked mount effect (React StrictMode) cannot race two
        // POSTs before either persists.
        if (autoCreateGuardRef.current !== project.id) {
          autoCreateGuardRef.current = project.id;
          await createSession();
        }
      } else {
        setSessions(sessionList);
        setActiveSessionId((currentActive) => {
          if (currentActive && sessionList.some((s) => s.id === currentActive)) {
            return currentActive;
          }
          return sessionList[0].id;
        });
      }
    } catch (err: unknown) {
      const errorObj = err as Error;
      setSessionsError(errorObj.message || "Failed to load sessions");
    } finally {
      setLoadingSessions(false);
    }
  }, [project.id, createSession]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetchSessions is stable callback from useCallback
    void fetchSessions();
  }, [fetchSessions]);

  // Load session messages when active session changes
  useEffect(() => {
    // Invalidate any in-flight details fetch from a previous session.
    const loadToken = ++sessionLoadTokenRef.current;

    if (!activeSessionId) {
      setMessages([]);
      return;
    }

    let isSubscribed = true;

    // Fast initial render from memory if available. If a send is already in
    // flight for this session, its optimistic messages are newer than anything
    // we hold here — leave them untouched.
    const cachedSession = sessionsRef.current.find(
      (s) => s.id === activeSessionId
    );
    if (sendSessionIdRef.current === activeSessionId) {
      // keep current messages
    } else if (cachedSession?.messages && cachedSession.messages.length > 0) {
      setMessages((cachedSession.messages as ChatUIMessage[]) ?? []);
    } else {
      setMessages([]);
    }

    async function loadActiveSessionDetails(sessionId: string) {
      try {
        const res = await fetch(
          `/api/projects/${project.id}/sessions/${sessionId}`
        );
        if (!res.ok) return;
        const sessionData = (await res.json()) as StoredProjectSession;

        // A superseded request (session switched, component unmounted, or a
        // send started while this was in flight) must not touch live state.
        if (!isSubscribed || loadToken !== sessionLoadTokenRef.current) return;

        // The server snapshot is only a fallback for an empty conversation:
        // never let it overwrite messages we already hold locally. We apply it
        // only when no send is in flight for this session and either local
        // state is still empty or the snapshot actually carries messages. An
        // optimistic user message (and its reply) therefore survives a late,
        // empty response, while a genuinely newer persisted transcript still
        // replaces a cached one.
        const isSendInFlight = sendSessionIdRef.current === sessionId;
        const hasLocalMessages = localMessagesRef.current.length > 0;
        const serverMessages = (sessionData?.messages ?? []) as ChatUIMessage[];
        if (isSendInFlight || (hasLocalMessages && serverMessages.length === 0)) {
          return;
        }

        if (sessionData?.messages) {
          setMessages(serverMessages);
          setSessions((prev) =>
            prev.map((s) =>
              s.id === sessionData.id ? { ...s, ...sessionData } : s
            )
          );
        }
      } catch (err) {
        console.warn("[ProjectWorkspace] Failed to load session details:", err);
      }
    }

    // Always fetch fresh session details from the server on session switch
    void loadActiveSessionDetails(activeSessionId);

    return () => {
      // Unmount guard. A session switch is covered by the next effect run
      // bumping the token, which invalidates this request's captured token.
      isSubscribed = false;
    };
  }, [activeSessionId, project.id, setMessages]);

  const handleDeleteSession = async (
    e: React.MouseEvent,
    sessionIdToDelete: string
  ) => {
    e.stopPropagation();

    // If generating on the session being deleted, abort the stream first
    if (isGenerating && sessionIdToDelete === activeSessionId) {
      stop();
    }

    try {
      const res = await fetch(
        `/api/projects/${project.id}/sessions/${sessionIdToDelete}`,
        { method: "DELETE" }
      );
      if (!res.ok) {
        throw new Error(await parseErrorResponse(res, "Failed to delete session"));
      }

      // Compute next active session outside the updater to keep state updaters pure
      if (activeSessionId === sessionIdToDelete) {
        const remaining = sessions.filter((s) => s.id !== sessionIdToDelete);
        setActiveSessionId(remaining.length > 0 ? remaining[0].id : null);
      }
      setSessions((prev) => prev.filter((s) => s.id !== sessionIdToDelete));
    } catch (err: unknown) {
      console.error("Failed to delete session", err);
    }
  };

  const handleStop = () => {
    const sessionId = activeSessionId;
    stop();
    if (!sessionId) return;
    void fetch(`/api/projects/chat/${encodeURIComponent(sessionId)}/stop`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    }).catch((err: unknown) => {
      console.error("Failed to stop project run", err);
    });
  };

  const handleApproveTool = useCallback(
    (approvalId: string) => {
      addToolApprovalResponse({ id: approvalId, approved: true });
    },
    [addToolApprovalResponse]
  );

  const handleDenyTool = useCallback(
    (approvalId: string, reason?: string) => {
      addToolApprovalResponse({
        id: approvalId,
        approved: false,
        reason: reason ?? "User rejected",
      });
    },
    [addToolApprovalResponse]
  );

  // Register a stream that is about to start so the abort-on-switch effect can
  // end it when the user leaves its session. Every stream-starting path
  // (`handleSubmit`, `handleRegenerate`) must register its own stream:
  // `latestStopRef` is read before the stream begins, so the captured `stop` is
  // the live instance's — the same instance the stream will run on. Reading the
  // ref later (inside the switch effect) would yield the *new*, idle instance
  // and leave the outgoing stream running.
  //
  // Inlined in each caller rather than shared through a helper: the React
  // compiler rejects ref writes in a function it cannot prove is a plain event
  // handler, and a shared helper trips `react-hooks/immutability`.

  // `regenerate` bypasses `handleSubmit`, so it must register its stream too;
  // otherwise a switch would not abort it and its transcript could leak into
  // the session the user moved to.
  const handleRegenerate = () => {
    if (activeSessionId) {
      sendSessionIdRef.current = activeSessionId;
      inFlightStopRef.current = {
        sessionId: activeSessionId,
        stop: latestStopRef.current,
      };
      sessionLoadTokenRef.current++;
    }
    regenerate();
  };

  const handleSubmit = async () => {
    const text = input.trim();
    if (!text || isGenerating || isCreatingSession) return;

    let targetSessionId = activeSessionId;
    if (!targetSessionId) {
      const newSession = await createSession();
      if (!newSession) return;
      targetSessionId = newSession.id;
    }

    setInput("");
    // Tag this send with the session it belongs to; `onFinish` reads this to
    // cache the transcript under the right session even if the user switches.
    sendSessionIdRef.current = targetSessionId;
    // Remember how to abort *this* stream. `latestStopRef` is read here, before
    // the send begins, so the captured `stop` is the live instance's — the same
    // instance `sendMessageRef` is about to drive. The abort-on-switch effect
    // then aborts exactly this stream when the user leaves the session.
    inFlightStopRef.current = {
      sessionId: targetSessionId,
      stop: latestStopRef.current,
    };
    // Starting a send invalidates any session-details fetch still in flight, so
    // its (now stale) snapshot cannot wipe the optimistic message.
    sessionLoadTokenRef.current++;
    await sendMessageRef.current(
      { text },
      {
        body: {
          projectId: project.id,
          sessionId: targetSessionId,
          ...(model ? { model } : {}),
        },
      }
    );
  };

  return (
    <div className="flex h-full flex-col bg-background overflow-hidden">
      {/* Top Ambient Banner */}
      {!project.trusted && (
        <ProjectTrustBanner
          project={project}
          onProjectUpdated={onProjectUpdated}
        />
      )}

      {/* Main Workspace Layout */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* Left Rail */}
        {/* Responsive gating: at 360px viewport fixed rails collapse center content to 0px.
            Session rail is hidden below md by default and toggled as an overlay on mobile. */}
        {mobileSessionsOpen && (
          <div
            className="fixed inset-0 z-20 bg-background/80 backdrop-blur-xs md:hidden"
            onClick={() => setMobileSessionsOpen(false)}
            aria-hidden="true"
          />
        )}
        <aside
          className={cn(
            "w-64 border-r border-border flex flex-col shrink-0",
            mobileSessionsOpen
              ? "fixed inset-y-0 left-0 z-30 bg-background shadow-xl"
              : "hidden md:flex bg-muted/10"
          )}
        >
          {/* Project Header */}
          <div className="p-3 border-b border-border space-y-2">
            <div className="flex items-center gap-2">
              <Button
                variant="ghost"
                size="icon-xs"
                onClick={onBack}
                aria-label="Back to projects"
                className="text-muted-foreground hover:text-foreground shrink-0"
              >
                <ArrowLeft className="size-4" />
              </Button>
              <h2
                className="font-semibold text-sm truncate text-foreground flex-1"
                title={project.name}
              >
                {project.name}
              </h2>
              <Button
                variant="ghost"
                size="icon-xs"
                onClick={handleOpenSettings}
                aria-label="Project settings"
                className="text-muted-foreground hover:text-foreground shrink-0"
              >
                <GearSix className="size-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="icon-xs"
                onClick={() => setMobileSessionsOpen(false)}
                aria-label="Close sessions"
                className="text-muted-foreground hover:text-foreground shrink-0 md:hidden"
              >
                <X className="size-3.5" />
              </Button>
            </div>

            <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground font-mono bg-muted/40 rounded px-2 py-1 truncate">
              <Folder className="size-3 shrink-0" />
              <span className="truncate" title={project.directoryPath}>
                {project.directoryPath}
              </span>
            </div>

            <div className="flex items-center justify-between pt-1">
              {project.trusted ? (
                <Badge
                  variant="outline"
                  className="border-success/30 bg-success/10 text-success gap-1 text-[11px] font-medium"
                >
                  <ShieldCheck className="size-3" />
                  Trusted
                </Badge>
              ) : (
                <Badge
                  variant="outline"
                  className="border-warning/30 bg-warning/10 text-warning gap-1 text-[11px] font-medium"
                >
                  <ShieldSlash className="size-3" />
                  Restricted
                </Badge>
              )}

              <Button
                size="xs"
                variant="outline"
                onClick={handleCreateSessionClick}
                disabled={isCreatingSession}
                className="text-xs h-6 px-2 gap-1"
                aria-label="New Session"
              >
                <Plus className="size-3" />
                New Session
              </Button>
            </div>
          </div>

          {/* Sessions List */}
          <div className="flex-1 overflow-y-auto p-2 space-y-1">
            <div className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Sessions ({sessions.length})
            </div>

            {loadingSessions ? (
              <div className="flex items-center justify-center py-6 text-muted-foreground">
                <Spinner className="size-4 mr-2" />
                <span className="text-xs">Loading sessions...</span>
              </div>
            ) : sessionsError ? (
              <div className="p-2 text-xs text-destructive flex flex-col gap-1">
                <div className="flex items-center gap-1">
                  <WarningCircle className="size-3.5" />
                  <span>{sessionsError}</span>
                </div>
                <Button
                  size="xs"
                  variant="outline"
                  onClick={fetchSessions}
                  className="mt-1"
                >
                  Retry
                </Button>
              </div>
            ) : sessions.length === 0 ? (
              <div className="text-center py-8 px-2 text-muted-foreground space-y-2">
                <ChatCircleText className="size-6 mx-auto text-muted-foreground" />
                <p className="text-xs">No active sessions.</p>
                <Button
                  size="xs"
                  variant="outline"
                  onClick={handleCreateSessionClick}
                  disabled={isCreatingSession}
                  className="text-xs"
                >
                  <Plus className="size-3 mr-1" />
                  Create Session
                </Button>
              </div>
            ) : (
              sessions.map((sess) => {
                const isActive = sess.id === activeSessionId;
                return (
                  <div key={sess.id} className="group flex items-center gap-1 rounded-lg">
                    <button
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => {
                        setActiveSessionId(sess.id);
                        setMobileSessionsOpen(false);
                      }}
                      className={cn(
                        "min-w-0 flex-1 rounded-lg px-2.5 py-2 text-left text-xs transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
                        isActive
                          ? "bg-accent text-accent-foreground font-medium border border-border"
                          : "hover:bg-muted text-muted-foreground hover:text-foreground"
                      )}
                    >
                      <span className="block truncate font-medium text-foreground" title={sess.title}>
                        {sess.title}
                      </span>
                      <span className="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground">
                        <Clock className="size-2.5" />
                        {sess.updatedAt ? formatRelativeTime(sess.updatedAt) : "Just now"}
                      </span>
                    </button>

                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label="Delete session"
                      className="opacity-100 md:opacity-0 md:group-hover:opacity-100 focus-visible:opacity-100 text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-opacity shrink-0"
                      onClick={(e) => handleDeleteSession(e, sess.id)}
                    >
                      <Trash className="size-3.5" />
                    </Button>
                  </div>
                );
              })
            )}
          </div>
        </aside>

        {/* Center Canvas */}
        <main className="flex-1 flex flex-col min-w-0 min-h-0 bg-background relative overflow-hidden">
          {/* Canvas Top Bar */}
          <div className="flex items-center justify-between px-4 py-2 border-b border-border bg-muted/10 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <Button
                variant={mobileSessionsOpen ? "secondary" : "ghost"}
                size="icon-xs"
                onClick={() => {
                  setMobileSessionsOpen((prev) => !prev);
                  setMobileFileTreeOpen(false);
                }}
                className="md:hidden text-muted-foreground hover:text-foreground shrink-0"
                aria-label="Toggle sessions list"
              >
                <SidebarSimple className="size-4" />
              </Button>
              <span
                className="font-semibold text-xs text-foreground truncate"
                title={activeSession ? activeSession.title : "No Session Selected"}
              >
                {activeSession ? activeSession.title : "No Session Selected"}
              </span>
              {activeSession && (
                <span className="text-[11px] font-mono text-muted-foreground bg-muted px-1.5 py-0.5 rounded">
                  {messages.length} messages
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              <Button
                variant={fileTreeOpen || mobileFileTreeOpen ? "secondary" : "ghost"}
                size="xs"
                onClick={() => {
                  // Derive the next state from the combined visibility: the tree
                  // is visible when either flag is set, so toggling both
                  // independently left it open on the first click.
                  if (window.matchMedia("(min-width: 768px)").matches) {
                    setFileTreeOpen((open) => !open);
                  } else {
                    setMobileFileTreeOpen((open) => !open);
                  }
                  setMobileSessionsOpen(false);
                }}
                className="gap-1.5 text-xs text-muted-foreground hover:text-foreground"
                aria-label="Toggle file explorer"
              >
                <Folder className="size-3.5" />
                <span>Files</span>
              </Button>
            </div>
          </div>

          {/* Conversation Feed */}
          <div className="flex-1 min-h-0 flex flex-col relative overflow-hidden">
            <Conversation className="flex-1">
              <ConversationContent
                scrollClassName="conversation-scroll"
                className="mx-auto max-w-4xl px-4 py-6 space-y-6"
              >
                {messages.length === 0 ? (
                  <ConversationEmptyState
                    title={
                      activeSession
                        ? "Workspace Chat Ready"
                        : "Select or Create a Session"
                    }
                    description={
                      activeSession
                        ? "Ask questions about your codebase, request shell operations, or edit files."
                        : "Choose an existing session from the left rail or click '+ New Session' to begin."
                    }
                  />
                ) : (
                  <>
                    {messages.map((message, index) => (
                      <ChatMessageRow
                        key={message.id}
                        message={message}
                        isLastMessage={index === messages.length - 1}
                        isStreaming={
                          isGenerating && index === messages.length - 1
                        }
                        onOpenArtifact={() => {}}
                        onApproveTool={handleApproveTool}
                        onDenyTool={handleDenyTool}
                        onFeedback={() => {}}
                        onRegenerate={handleRegenerate}
                      />
                    ))}

                    {isGenerating &&
                      messages.length > 0 &&
                      messages[messages.length - 1].role === "user" && (
                        <ChatMessageRow
                          isLastMessage={true}
                          isStreaming={true}
                          key="pending-assistant-warming-up"
                          message={{
                            id: "pending-assistant-warming-up",
                            role: "assistant",
                            parts: [],
                          }}
                          onOpenArtifact={() => {}}
                          onApproveTool={handleApproveTool}
                          onDenyTool={handleDenyTool}
                          onFeedback={() => {}}
                          onRegenerate={handleRegenerate}
                        />
                      )}
                  </>
                )}
              </ConversationContent>
              <ConversationScrollButton />
            </Conversation>

            {chatError && (
              <div className="mx-auto mb-2 w-full max-w-3xl px-4">
                <div className="flex items-center justify-between gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-destructive text-xs">
                  <div className="flex items-center gap-2">
                    <WarningCircle className="size-4 shrink-0" />
                    <span>{chatError.message || "An error occurred."}</span>
                  </div>
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={handleRegenerate}
                    className="border-destructive/30 hover:bg-destructive/20"
                  >
                    Retry
                  </Button>
                </div>
              </div>
            )}

            {/* Bottom Composer */}
            <div className="p-4 border-t border-border bg-background">
              <PromptInput
                onSubmit={handleSubmit}
                className="mx-auto max-w-3xl"
              >
                <PromptInputBody>
                  <PromptInputTextarea
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    placeholder="Ask about your project, run commands, or edit files..."
                    disabled={isGenerating || isCreatingSession}
                  />
                </PromptInputBody>
                <PromptInputFooter>
                  <PromptInputTools>
                    <ModelSelector>
                      <ModelSelectorTrigger asChild>
                        <Button
                          aria-label="Select model"
                          className="max-w-[220px] gap-1.5 px-2 text-muted-foreground"
                          size="sm"
                          type="button"
                          variant="ghost"
                        >
                          <Cpu className="size-3.5 shrink-0" />
                          <ModelSelectorName>{activeModelLabel}</ModelSelectorName>
                          <CaretUpDown className="size-3 shrink-0" />
                        </Button>
                      </ModelSelectorTrigger>
                      <ModelSelectorContent title="Select a model">
                        <ModelSelectorInput placeholder="Search models..." />
                        <ModelSelectorList>
                          <ModelSelectorEmpty>
                            {modelsLoading ? "Loading models..." : "No models found."}
                          </ModelSelectorEmpty>
                          {groups.map((group) => (
                            <ModelSelectorGroup
                              heading={group.providerName}
                              key={group.providerId}
                            >
                              {group.models.map((m) => {
                                const ref = encodeModelRef(group.providerId, m.modelId);
                                return (
                                  <ModelSelectorItem
                                    key={ref}
                                    onSelect={() => setSelectedModel(ref)}
                                    value={`${group.providerName} ${m.displayName} ${m.modelId}`}
                                  >
                                    <ModelSelectorName>{m.displayName}</ModelSelectorName>
                                    {model === ref ? (
                                      <Check className="ml-auto size-4 shrink-0" />
                                    ) : (
                                      <div className="ml-auto size-4 shrink-0" />
                                    )}
                                  </ModelSelectorItem>
                                );
                              })}
                            </ModelSelectorGroup>
                          ))}
                        </ModelSelectorList>
                      </ModelSelectorContent>
                    </ModelSelector>
                    {isGenerating && (
                      <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                        <Spinner className="size-3" />
                        Responding...
                      </span>
                    )}
                    {isCreatingSession && (
                      <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                        <Spinner className="size-3" />
                        Initializing session...
                      </span>
                    )}
                  </PromptInputTools>
                  <PromptInputSubmit
                    disabled={(!input.trim() && !isGenerating) || isCreatingSession}
                    onStop={handleStop}
                    status={status}
                  />
                </PromptInputFooter>
              </PromptInput>
            </div>
          </div>
        </main>

        {/* Right Drawer: File Tree */}
        {(fileTreeOpen || mobileFileTreeOpen) && (
          <>
            {mobileFileTreeOpen && (
              <div
                className="fixed inset-0 z-20 bg-background/80 backdrop-blur-xs md:hidden"
                onClick={() => setMobileFileTreeOpen(false)}
                aria-hidden="true"
              />
            )}
            <ProjectFileTree
              projectId={project.id}
              onClose={() => {
                setFileTreeOpen(false);
                setMobileFileTreeOpen(false);
              }}
              className={cn(
                mobileFileTreeOpen && "flex fixed inset-y-0 right-0 z-30 shadow-xl"
              )}
            />
          </>
        )}
      </div>

      {/* Project Settings Dialog */}
      <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Project Settings</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-foreground">Project Name</label>
              <Input
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                placeholder="Project name"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-foreground">Description</label>
              <Input
                value={editDesc}
                onChange={(e) => setEditDesc(e.target.value)}
                placeholder="Optional description"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-foreground">Custom Instructions</label>
              <Textarea
                value={editInstructions}
                onChange={(e) => setEditInstructions(e.target.value)}
                placeholder="Custom agent instructions for this project..."
                rows={4}
              />
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setSettingsOpen(false)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={savingSettings || !editName.trim()}
              onClick={handleSaveSettings}
            >
              {savingSettings ? <Spinner className="size-3 mr-1" /> : null}
              Save Changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

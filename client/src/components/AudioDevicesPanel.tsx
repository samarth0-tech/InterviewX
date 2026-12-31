"use client";

export interface AudioDeviceEntry {
  deviceId: string;
  label: string;
}

export interface AudioPanelMicDiagnostics {
  label: string;
  enabled: boolean;
  muted: boolean;
  readyState: string;
}

export interface AudioPanelPlaybackDiagnostics {
  hasSrcObject: boolean;
  paused: boolean;
  muted: boolean;
  volume: number;
  remoteAudioTracks: number;
  playError: string | null;
}

export interface AudioPanelWebRtcCounters {
  connectionState: string;
  iceConnectionState: string;
  outboundBytesSent: number | null;
  outboundPacketsSent: number | null;
  inboundBytesReceived: number | null;
  audioSenderCount: number;
  audioSenderTrackState: string;
  audioSenderTrackEnabled: string;
  audioSenderTrackMuted: string;
  audioTransceiverDirection: string;
  audioTransceiverCurrentDirection: string;
}

export interface AudioPanelEventCounters {
  aiTranscriptEvents: number;
  userTranscriptEvents: number;
  lastEventType: string | null;
  lastError: string | null;
}

interface AudioDevicesPanelProps {
  micDevices: AudioDeviceEntry[];
  selectedMicId: string;
  onSelectMicId: (deviceId: string) => void;
  supportsSinkId: boolean;
  speakerDevices: AudioDeviceEntry[];
  selectedSpeakerId: string;
  onSelectSpeakerId: (deviceId: string) => void;
  isBusyOrActive: boolean;
  isTestingMic: boolean;
  onToggleTestMic: () => void;
  micLevelPercent: number;
  micEndedReason: string | null;
  onTestSpeaker: () => void;
  speakerTestStatus: string | null;
  onUnmutePlayAudio: () => void;
  diagnosticsExpanded: boolean;
  onToggleDiagnostics: () => void;
  micDiagnostics: AudioPanelMicDiagnostics | null;
  audioDiagnostics: AudioPanelPlaybackDiagnostics;
  webrtcCounters: AudioPanelWebRtcCounters;
  eventCounters: AudioPanelEventCounters;
  activeModel: string;
  isMuted: boolean;
  errorMessage: string | null;
}

export default function AudioDevicesPanel({
  micDevices,
  selectedMicId,
  onSelectMicId,
  supportsSinkId,
  speakerDevices,
  selectedSpeakerId,
  onSelectSpeakerId,
  isBusyOrActive,
  isTestingMic,
  onToggleTestMic,
  micLevelPercent,
  micEndedReason,
  onTestSpeaker,
  speakerTestStatus,
  onUnmutePlayAudio,
  diagnosticsExpanded,
  onToggleDiagnostics,
  micDiagnostics,
  audioDiagnostics,
  webrtcCounters,
  eventCounters,
  activeModel,
  isMuted,
  errorMessage,
}: AudioDevicesPanelProps) {
  const hasWarning = Boolean(micEndedReason) || Boolean(audioDiagnostics.playError);
  const connectionBadgeLabel =
    webrtcCounters.connectionState === "new"
      ? "idle"
      : webrtcCounters.connectionState;

  return (
    <div className="flex flex-col gap-4">
      {errorMessage && (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/40 bg-rose-500/15 px-4 py-3 text-sm text-rose-200"
        >
          {errorMessage}
        </div>
      )}

      {micEndedReason && (
        <div
          role="alert"
          className="rounded-xl border border-amber-500/40 bg-amber-500/15 px-4 py-3 text-xs text-amber-200"
        >
          <strong>Microphone track ended unexpectedly:</strong> {micEndedReason}.
          If using Bluetooth earbuds on Windows, try selecting your built-in
          microphone array below.
        </div>
      )}

      {/* Top Row: Microphone & Input (7 cols) + Speaker & Playback (5 cols) */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* Microphone & Input Card */}
        <section
          aria-labelledby="mic-input-heading"
          className="flex flex-col gap-4 rounded-xl border border-zinc-800 bg-zinc-900/60 p-5 xl:col-span-7"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2
                id="mic-input-heading"
                className="text-sm font-semibold uppercase tracking-wider text-zinc-200"
              >
                Microphone &amp; Input
              </h2>
              <p className="text-xs text-zinc-400">
                Choose your input device and verify levels locally before starting.
              </p>
            </div>
            {isTestingMic && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-500/40 bg-sky-500/15 px-2.5 py-0.5 text-[11px] font-medium text-sky-300">
                <span
                  aria-hidden="true"
                  className="h-1.5 w-1.5 rounded-full bg-sky-400"
                />
                Test Active (Local Only)
              </span>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="mic-device-select"
              className="text-xs font-medium text-zinc-300"
            >
              Microphone Device
            </label>
            <select
              id="mic-device-select"
              value={selectedMicId}
              disabled={isBusyOrActive}
              onChange={(e) => onSelectMicId(e.target.value)}
              className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <option value="">System Default Microphone</option>
              {micDevices.map((dev) => (
                <option key={dev.deviceId} value={dev.deviceId}>
                  {dev.label}
                </option>
              ))}
            </select>
            <p className="font-mono text-[11px] text-zinc-500">
              Active stream: {micDiagnostics?.label ?? "none"}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={onToggleTestMic}
              disabled={isBusyOrActive}
              aria-pressed={isTestingMic}
              className={`inline-flex min-h-9 items-center justify-center rounded-lg border px-4 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 disabled:cursor-not-allowed disabled:opacity-50 ${
                isTestingMic
                  ? "border-sky-500/60 bg-sky-500/20 text-sky-200 hover:bg-sky-500/30"
                  : "border-zinc-700 bg-zinc-800 text-zinc-100 hover:bg-zinc-700"
              }`}
            >
              {isTestingMic ? "Stop Test Mic" : "Test Mic (Local Only)"}
            </button>

            {isBusyOrActive && (
              <p className="text-xs text-amber-300/90">
                Mic test is disabled while an interview session is active.
              </p>
            )}
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between text-xs text-zinc-400">
              <span>
                Mic Input Level{" "}
                {micDiagnostics ? `(${micDiagnostics.label})` : "(inactive)"}
              </span>
              <span className="font-mono text-zinc-200">{micLevelPercent}%</span>
            </div>
            <div
              role="progressbar"
              aria-label="Microphone input level"
              aria-valuenow={micLevelPercent}
              aria-valuemin={0}
              aria-valuemax={100}
              className="h-2.5 w-full overflow-hidden rounded-full bg-zinc-800"
            >
              <div
                className="h-full bg-emerald-400 transition-[width] duration-75 motion-reduce:transition-none"
                style={{ width: `${micLevelPercent}%` }}
              />
            </div>
          </div>
        </section>

        {/* Speaker & Playback Card */}
        <section
          aria-labelledby="speaker-playback-heading"
          className="flex flex-col gap-4 rounded-xl border border-zinc-800 bg-zinc-900/60 p-5 xl:col-span-5"
        >
          <div>
            <h2
              id="speaker-playback-heading"
              className="text-sm font-semibold uppercase tracking-wider text-zinc-200"
            >
              Speaker &amp; Playback
            </h2>
            <p className="text-xs text-zinc-400">
              Verify audio output or resume remote interviewer playback.
            </p>
          </div>

          {supportsSinkId && speakerDevices.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="speaker-device-select"
                className="text-xs font-medium text-zinc-300"
              >
                Speaker Output Device
              </label>
              <select
                id="speaker-device-select"
                value={selectedSpeakerId}
                onChange={(e) => onSelectSpeakerId(e.target.value)}
                className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
              >
                <option value="">System Default Speaker</option>
                {speakerDevices.map((dev) => (
                  <option key={dev.deviceId} value={dev.deviceId}>
                    {dev.label}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onTestSpeaker}
              className="inline-flex min-h-9 items-center rounded-lg border border-zinc-700 bg-zinc-950 px-3.5 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:bg-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
            >
              Test Speaker (Local Beep)
            </button>
            <button
              type="button"
              onClick={onUnmutePlayAudio}
              className="inline-flex min-h-9 items-center rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3.5 py-1.5 text-xs font-semibold text-emerald-200 transition-colors hover:bg-emerald-500/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
            >
              Unmute / Play Audio
            </button>
          </div>

          {speakerTestStatus && (
            <p className="font-mono text-[11px] text-sky-300">
              Speaker test: {speakerTestStatus}
            </p>
          )}

          <p className="mt-auto rounded-lg border border-zinc-800/90 bg-zinc-950/60 px-3 py-2.5 text-xs leading-relaxed text-zinc-400">
            Remote WebRTC playback stays mounted at the shell root using your
            browser&apos;s output device, so audio continues smoothly while
            switching sidebar views.
          </p>
        </section>
      </div>

      {/* Live Audio Diagnostics Card (Full Width) */}
      <section
        aria-labelledby="audio-diagnostics-heading"
        className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              aria-expanded={diagnosticsExpanded}
              onClick={onToggleDiagnostics}
              className="inline-flex min-h-8 items-center gap-2 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1 text-xs font-semibold uppercase tracking-wider text-zinc-200 transition-colors hover:bg-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
            >
              <span id="audio-diagnostics-heading">Live Audio Diagnostics</span>
              <span className="font-mono text-[10px] text-zinc-400">
                {diagnosticsExpanded ? "Hide" : "Show"}
              </span>
            </button>

            <span
              className={`rounded-full border px-2.5 py-0.5 font-mono text-[11px] ${
                webrtcCounters.connectionState === "connected"
                  ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                  : "border-zinc-700 bg-zinc-950 text-zinc-400"
              }`}
            >
              {connectionBadgeLabel}
            </span>

            {hasWarning && (
              <span className="rounded-full border border-rose-500/40 bg-rose-500/15 px-2.5 py-0.5 text-[11px] font-medium text-rose-300">
                Warning
              </span>
            )}
          </div>

          <span className="text-[11px] text-zinc-500">
            Diagnostics stay strictly local in your browser.
          </span>
        </div>

        <div className={diagnosticsExpanded ? "mt-4 flex flex-col gap-4" : "hidden"}>
          {/* Summary Metric Tiles */}
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <div className="rounded-lg border border-zinc-800/90 bg-zinc-950/70 p-3">
              <p className="text-[11px] text-zinc-400">Active Model</p>
              <p className="mt-1 truncate font-mono text-xs font-medium text-zinc-100">
                {activeModel}
              </p>
            </div>
            <div className="rounded-lg border border-zinc-800/90 bg-zinc-950/70 p-3">
              <p className="text-[11px] text-zinc-400">Mic Muted</p>
              <p className="mt-1 font-mono text-xs font-medium text-zinc-100">
                {isMuted ? "yes" : "no"}
              </p>
            </div>
            <div className="rounded-lg border border-zinc-800/90 bg-zinc-950/70 p-3">
              <p className="text-[11px] text-zinc-400">PC / ICE State</p>
              <p className="mt-1 font-mono text-xs font-medium text-zinc-100">
                {webrtcCounters.connectionState} /{" "}
                {webrtcCounters.iceConnectionState}
              </p>
            </div>
            <div className="rounded-lg border border-zinc-800/90 bg-zinc-950/70 p-3">
              <p className="text-[11px] text-zinc-400">Transcript Events</p>
              <p className="mt-1 font-mono text-xs font-medium text-zinc-100">
                AI {eventCounters.aiTranscriptEvents} · You{" "}
                {eventCounters.userTranscriptEvents}
              </p>
            </div>
          </div>

          {/* Detailed Diagnostic Sub-Panels */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div className="rounded-lg border border-zinc-800/90 bg-zinc-950/70 p-3">
              <p className="mb-1.5 text-xs font-semibold text-zinc-200">
                Local Mic
              </p>
              {micDiagnostics ? (
                <dl className="grid grid-cols-2 gap-x-2 gap-y-1 font-mono text-[11px] text-zinc-400">
                  <dt>device:</dt>
                  <dd className="truncate text-zinc-200">
                    {micDiagnostics.label}
                  </dd>
                  <dt>readyState:</dt>
                  <dd className="text-zinc-200">{micDiagnostics.readyState}</dd>
                  <dt>enabled:</dt>
                  <dd className="text-zinc-200">
                    {String(micDiagnostics.enabled)}
                  </dd>
                  <dt>muted:</dt>
                  <dd className="text-zinc-200">
                    {String(micDiagnostics.muted)}
                  </dd>
                  <dt>micEndedReason:</dt>
                  <dd className="break-words text-amber-300">
                    {micEndedReason ?? "none"}
                  </dd>
                </dl>
              ) : (
                <p className="font-mono text-[11px] text-zinc-500">
                  No active mic stream (click &quot;Test Mic (Local Only)&quot;
                  to verify).
                </p>
              )}
            </div>

            <div className="rounded-lg border border-zinc-800/90 bg-zinc-950/70 p-3">
              <p className="mb-1.5 text-xs font-semibold text-zinc-200">
                Remote &lt;audio&gt;
              </p>
              <dl className="grid grid-cols-2 gap-x-2 gap-y-1 font-mono text-[11px] text-zinc-400">
                <dt>hasSrcObject:</dt>
                <dd className="text-zinc-200">
                  {String(audioDiagnostics.hasSrcObject)}
                </dd>
                <dt>paused:</dt>
                <dd className="text-zinc-200">
                  {String(audioDiagnostics.paused)}
                </dd>
                <dt>muted / vol:</dt>
                <dd className="text-zinc-200">
                  {String(audioDiagnostics.muted)} / {audioDiagnostics.volume}
                </dd>
                <dt>remoteTracks:</dt>
                <dd className="text-zinc-200">
                  {audioDiagnostics.remoteAudioTracks}
                </dd>
                <dt>play() error:</dt>
                <dd className="break-words text-rose-300">
                  {audioDiagnostics.playError ?? "none"}
                </dd>
              </dl>
            </div>

            <div className="rounded-lg border border-zinc-800/90 bg-zinc-950/70 p-3">
              <p className="mb-1.5 text-xs font-semibold text-zinc-200">
                WebRTC Counters
              </p>
              <dl className="grid grid-cols-2 gap-x-2 gap-y-1 font-mono text-[11px] text-zinc-400">
                <dt>outbound bytes / pkts:</dt>
                <dd className="text-zinc-200">
                  {webrtcCounters.outboundBytesSent ?? "N/A"} /{" "}
                  {webrtcCounters.outboundPacketsSent ?? "N/A"}
                </dd>
                <dt>inbound bytesRecv:</dt>
                <dd className="text-zinc-200">
                  {webrtcCounters.inboundBytesReceived ?? "N/A"}
                </dd>
                <dt>audioSender:</dt>
                <dd className="break-words text-zinc-200">
                  count={webrtcCounters.audioSenderCount}, state=
                  {webrtcCounters.audioSenderTrackState}, enabled=
                  {webrtcCounters.audioSenderTrackEnabled}, muted=
                  {webrtcCounters.audioSenderTrackMuted}
                </dd>
                <dt>audioTransceiver:</dt>
                <dd className="break-words text-zinc-200">
                  dir={webrtcCounters.audioTransceiverDirection}, currentDir=
                  {webrtcCounters.audioTransceiverCurrentDirection}
                </dd>
              </dl>
            </div>

            <div className="rounded-lg border border-zinc-800/90 bg-zinc-950/70 p-3">
              <p className="mb-1.5 text-xs font-semibold text-zinc-200">
                Event Counters
              </p>
              <dl className="grid grid-cols-2 gap-x-2 gap-y-1 font-mono text-[11px] text-zinc-400">
                <dt>aiTranscriptEvents:</dt>
                <dd className="text-zinc-200">
                  {eventCounters.aiTranscriptEvents}
                </dd>
                <dt>userTranscriptEvents:</dt>
                <dd className="text-zinc-200">
                  {eventCounters.userTranscriptEvents}
                </dd>
                <dt>lastEventType:</dt>
                <dd className="break-words text-zinc-200">
                  {eventCounters.lastEventType ?? "none"}
                </dd>
                <dt>lastError:</dt>
                <dd className="break-words text-rose-300">
                  {eventCounters.lastError ?? "none"}
                </dd>
              </dl>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

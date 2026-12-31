"use client";

import { useCallback, useEffect, useRef, useState } from "react";

interface CameraDeviceOption {
  deviceId: string;
  label: string;
}

interface CameraPreviewPanelProps {
  stopSignal: number;
  onActiveChange?: (isActive: boolean) => void;
}

function getCameraErrorMessage(err: unknown): {
  message: string;
  resetDevice: boolean;
} {
  if (err instanceof DOMException) {
    if (err.name === "NotAllowedError" || err.name === "PermissionDeniedError") {
      return {
        message:
          "Camera permission was denied. Allow camera access in your browser site settings and try again.",
        resetDevice: false,
      };
    }
    if (err.name === "NotFoundError" || err.name === "DevicesNotFoundError") {
      return {
        message:
          "No webcam was detected on this device. Connect a camera and try again.",
        resetDevice: false,
      };
    }
    if (err.name === "NotReadableError" || err.name === "TrackStartError") {
      return {
        message:
          "Your camera is already in use by another application. Close it and try again.",
        resetDevice: false,
      };
    }
    if (err.name === "OverconstrainedError") {
      return {
        message:
          "The selected camera is unavailable. Selection has been reset — try another camera.",
        resetDevice: true,
      };
    }
  }
  return {
    message:
      err instanceof Error
        ? err.message
        : "Unable to access camera. Check browser permissions and try again.",
    resetDevice: false,
  };
}

function stopStreamTracks(stream: MediaStream | null): void {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    track.stop();
  }
}

async function fetchVideoDevices(): Promise<CameraDeviceOption[] | null> {
  if (
    typeof navigator === "undefined" ||
    !navigator.mediaDevices ||
    typeof navigator.mediaDevices.enumerateDevices !== "function"
  ) {
    return null;
  }
  const devices = await navigator.mediaDevices.enumerateDevices();
  const cameras: CameraDeviceOption[] = [];
  let idx = 1;
  for (const dev of devices) {
    if (dev.kind === "videoinput") {
      cameras.push({
        deviceId: dev.deviceId,
        label: dev.label || `Camera ${idx++}`,
      });
    }
  }
  return cameras;
}

export default function CameraPreviewPanel({
  stopSignal,
  onActiveChange,
}: CameraPreviewPanelProps) {
  const [devices, setDevices] = useState<CameraDeviceOption[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState("");
  const [isCameraOn, setIsCameraOn] = useState(false);
  const [isStarting, setIsStarting] = useState(false);
  const [isMirrored, setIsMirrored] = useState(true);
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [activeStream, setActiveStream] = useState<MediaStream | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const requestIdRef = useRef(0);
  const mountedRef = useRef(true);
  const stoppingRef = useRef(false);
  const prevStopSignalRef = useRef(stopSignal);
  const onActiveChangeRef = useRef(onActiveChange);
  const lastEmittedActiveRef = useRef<boolean | null>(null);

  useEffect(() => {
    onActiveChangeRef.current = onActiveChange;
  }, [onActiveChange]);

  const emitActiveChange = useCallback((isActive: boolean) => {
    if (lastEmittedActiveRef.current === isActive) return;
    lastEmittedActiveRef.current = isActive;
    onActiveChangeRef.current?.(isActive);
  }, []);

  // Sync <video>.srcObject whenever activeStream changes
  useEffect(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return;
    if (activeStream) {
      videoEl.srcObject = activeStream;
      void videoEl.play().catch(() => {
        // Muted inline preview rarely rejects autoplay; ignore safely.
      });
    } else {
      videoEl.srcObject = null;
    }
  }, [activeStream, isCollapsed]);

  const stopCameraHardware = useCallback(() => {
    requestIdRef.current += 1;
    stoppingRef.current = true;
    const current = streamRef.current;
    streamRef.current = null;
    stopStreamTracks(current);
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    stoppingRef.current = false;
  }, []);

  const stopCamera = useCallback(() => {
    stopCameraHardware();
    setActiveStream(null);
    setIsCameraOn(false);
    setIsStarting(false);
    emitActiveChange(false);
  }, [emitActiveChange, stopCameraHardware]);

  const refreshDevices = useCallback(async () => {
    try {
      const list = await fetchVideoDevices();
      if (list && mountedRef.current) {
        setDevices(list);
      }
    } catch {
      // Ignore device enumeration errors before permission is granted.
    }
  }, []);

  // Load camera list on mount and listen for device changes
  useEffect(() => {
    mountedRef.current = true;
    const mediaDevices =
      typeof navigator !== "undefined" ? navigator.mediaDevices : undefined;
    if (!mediaDevices || typeof mediaDevices.enumerateDevices !== "function") {
      return () => {
        mountedRef.current = false;
      };
    }

    let cancelled = false;
    const load = () => {
      void fetchVideoDevices()
        .then((list) => {
          if (!cancelled && list) {
            setDevices(list);
          }
        })
        .catch(() => {
          // Ignore enumeration failures.
        });
    };

    load();
    if (typeof mediaDevices.addEventListener === "function") {
      mediaDevices.addEventListener("devicechange", load);
      return () => {
        cancelled = true;
        mountedRef.current = false;
        mediaDevices.removeEventListener("devicechange", load);
      };
    }

    return () => {
      cancelled = true;
      mountedRef.current = false;
    };
  }, []);

  // Clean up camera hardware on component unmount
  useEffect(() => {
    return () => {
      mountedRef.current = false;
      stopCameraHardware();
      emitActiveChange(false);
    };
  }, [emitActiveChange, stopCameraHardware]);

  // Stop camera automatically when an interview ends (stopSignal increments)
  useEffect(() => {
    if (stopSignal === prevStopSignalRef.current) {
      return;
    }
    prevStopSignalRef.current = stopSignal;

    // Immediately release hardware tracks synchronously
    stopCameraHardware();
    emitActiveChange(false);

    // Update React state asynchronously to avoid cascading-render lint rule
    queueMicrotask(() => {
      if (!mountedRef.current) return;
      setActiveStream(null);
      setIsCameraOn(false);
      setIsStarting(false);
    });
  }, [emitActiveChange, stopSignal, stopCameraHardware]);

  const startCamera = useCallback(
    async (deviceIdOverride?: string) => {
      setError(null);
      setNotice(null);

      if (
        typeof navigator === "undefined" ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== "function"
      ) {
        setError(
          "Camera preview is not supported in this browser or context (requires localhost or HTTPS)."
        );
        return;
      }

      const targetDeviceId =
        deviceIdOverride !== undefined ? deviceIdOverride : selectedDeviceId;

      // Stop any existing stream cleanly before requesting the new one
      stopCameraHardware();
      setActiveStream(null);
      setIsCameraOn(false);
      setIsStarting(true);

      const currentRequestId = ++requestIdRef.current;

      const videoConstraints: MediaTrackConstraints = targetDeviceId
        ? {
            deviceId: { exact: targetDeviceId },
            width: { ideal: 640 },
            height: { ideal: 360 },
          }
        : {
            width: { ideal: 640 },
            height: { ideal: 360 },
            facingMode: "user",
          };

      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: videoConstraints,
          audio: false,
        });
      } catch (err) {
        if (currentRequestId !== requestIdRef.current || !mountedRef.current) {
          return;
        }
        const { message, resetDevice } = getCameraErrorMessage(err);
        if (resetDevice) {
          setSelectedDeviceId("");
        }
        setError(message);
        setIsStarting(false);
        setIsCameraOn(false);
        emitActiveChange(false);
        return;
      }

      // Guard against race condition: user turned off camera, session ended, or unmounted
      if (currentRequestId !== requestIdRef.current || !mountedRef.current) {
        stopStreamTracks(stream);
        if (!streamRef.current) {
          emitActiveChange(false);
        }
        return;
      }

      const videoTrack = stream.getVideoTracks()[0];
      if (videoTrack) {
        videoTrack.addEventListener("ended", () => {
          if (stoppingRef.current || streamRef.current !== stream) {
            return;
          }
          streamRef.current = null;
          if (videoRef.current) {
            videoRef.current.srcObject = null;
          }
          emitActiveChange(false);
          if (mountedRef.current) {
            setActiveStream(null);
            setIsCameraOn(false);
            setIsStarting(false);
            setNotice("Camera disconnected or stopped by the browser.");
          }
        });
      }

      streamRef.current = stream;
      setActiveStream(stream);
      setIsCameraOn(true);
      setIsStarting(false);
      emitActiveChange(true);
      void refreshDevices();
    },
    [emitActiveChange, refreshDevices, selectedDeviceId, stopCameraHardware]
  );

  const handleToggleCamera = () => {
    if (isCameraOn || isStarting) {
      stopCamera();
      setNotice(null);
      return;
    }
    setIsCollapsed(false);
    void startCamera();
  };

  const handleDeviceChange = (nextDeviceId: string) => {
    setSelectedDeviceId(nextDeviceId);
    if (isCameraOn) {
      void startCamera(nextDeviceId);
    }
  };

  return (
    <section
      aria-labelledby="camera-preview-heading"
      className="flex flex-col rounded-xl border border-zinc-800 bg-zinc-900/60"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 px-4 py-3">
        <div className="flex items-center gap-2">
          <h2
            id="camera-preview-heading"
            className="text-sm font-semibold uppercase tracking-wider text-zinc-300"
          >
            Camera
          </h2>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-medium ${
              isCameraOn
                ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                : "border-zinc-700 bg-zinc-800/80 text-zinc-400"
            }`}
          >
            <span
              aria-hidden="true"
              className={`h-1.5 w-1.5 rounded-full ${
                isCameraOn ? "bg-emerald-400" : "bg-zinc-500"
              }`}
            />
            {isCameraOn ? "On" : isStarting ? "Starting" : "Off"}
          </span>
        </div>

        <button
          type="button"
          onClick={() => setIsCollapsed((prev) => !prev)}
          aria-expanded={!isCollapsed}
          className="rounded-md border border-zinc-700 bg-zinc-950 px-2 py-0.5 text-[11px] font-medium text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200"
        >
          {isCollapsed ? "Show" : "Hide"}
        </button>
      </div>

      {!isCollapsed && (
        <div className="flex flex-col gap-3 p-4">
          <p className="rounded-md border border-zinc-800 bg-zinc-950/70 px-2.5 py-1.5 text-[11px] text-zinc-400">
            Local only — video never leaves your browser
          </p>

          {/* Preview surface */}
          {isCameraOn ? (
            <div className="relative aspect-video w-full overflow-hidden rounded-lg border border-zinc-800 bg-black">
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className={`h-full w-full object-cover ${
                  isMirrored ? "-scale-x-100" : ""
                }`}
              />
            </div>
          ) : (
            <div className="flex items-center justify-center rounded-lg border border-dashed border-zinc-800 bg-zinc-950/60 px-4 py-6 text-center">
              <p className="text-xs text-zinc-500">
                {isStarting
                  ? "Waiting for camera permission..."
                  : "Camera is off. Turn it on anytime to check your framing."}
              </p>
            </div>
          )}

          {/* Controls */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleToggleCamera}
              className={`inline-flex min-h-8 items-center justify-center rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-300 ${
                isCameraOn || isStarting
                  ? "border-rose-500/40 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25"
                  : "border-zinc-700 bg-zinc-800 text-zinc-100 hover:bg-zinc-700"
              }`}
            >
              {isStarting
                ? "Cancel"
                : isCameraOn
                  ? "Camera Off"
                  : "Camera On"}
            </button>

            <button
              type="button"
              onClick={() => setIsMirrored((prev) => !prev)}
              aria-pressed={isMirrored}
              className={`inline-flex min-h-8 items-center justify-center rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-300 ${
                isMirrored
                  ? "border-sky-500/40 bg-sky-500/15 text-sky-200 hover:bg-sky-500/25"
                  : "border-zinc-700 bg-zinc-950 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200"
              }`}
            >
              Mirror
            </button>
          </div>

          {/* Webcam Selector */}
          <div className="flex flex-col gap-1">
            <label
              htmlFor="camera-device-select"
              className="text-[11px] font-medium text-zinc-400"
            >
              Webcam Device
            </label>
            <select
              id="camera-device-select"
              value={selectedDeviceId}
              onChange={(e) => handleDeviceChange(e.target.value)}
              className="rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
            >
              <option value="">Default Camera</option>
              {devices.map((dev) => (
                <option key={dev.deviceId} value={dev.deviceId}>
                  {dev.label}
                </option>
              ))}
            </select>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-md border border-rose-500/40 bg-rose-500/15 px-3 py-2 text-xs text-rose-200"
            >
              {error}
            </div>
          )}

          {notice && (
            <div
              role="status"
              className="rounded-md border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-200"
            >
              {notice}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

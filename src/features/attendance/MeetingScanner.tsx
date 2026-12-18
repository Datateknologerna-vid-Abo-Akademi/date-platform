import * as React from "react";
import { Button } from "@/components/ui/button";
import { m } from "@/paraglide/messages";
import { scannedAttendanceCode } from "./validation";

export function MeetingScanner({ slug, onCode }: { slug: string; onCode: (code: string) => void }) {
  const video = React.useRef<HTMLVideoElement>(null);
  const [scanning, setScanning] = React.useState(false);
  const [error, setError] = React.useState("");
  React.useEffect(() => {
    if (!scanning) return;
    let stopped = false;
    let timer: number | undefined;
    let stream: MediaStream | undefined;
    const player = video.current;
    function stop() {
      stream?.getTracks().forEach((track) => {
        track.stop();
      });
      if (player) player.srcObject = null;
    }
    async function start() {
      if (import.meta.env.SSR) return;
      try {
        const { default: decode } = await import("jsqr");
        if (stopped || !player) return;
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" } },
        });
        if (stopped) {
          stop();
          return;
        }
        player.srcObject = stream;
        await player.play();
        if (stopped) return;
        const canvas = document.createElement("canvas");
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (!context) throw new Error();
        timer = window.setInterval(() => {
          if (!player.videoWidth || !player.videoHeight) return;
          canvas.width = Math.min(640, player.videoWidth);
          canvas.height = Math.round((canvas.width * player.videoHeight) / player.videoWidth);
          context.drawImage(player, 0, 0, canvas.width, canvas.height);
          const image = context.getImageData(0, 0, canvas.width, canvas.height);
          const qr = decode(image.data, image.width, image.height);
          if (!qr) return;
          const code = scannedAttendanceCode(qr.data, window.location.origin, slug);
          if (!code) {
            setError(m.meeting_wrong_qr());
            return;
          }
          onCode(code);
          setError("");
          setScanning(false);
        }, 250);
      } catch {
        if (!stopped) {
          setScanning(false);
          setError(m.meeting_camera_error());
        }
      }
    }
    const frame = window.requestAnimationFrame(async () => {
      await start();
    });
    return () => {
      stopped = true;
      window.cancelAnimationFrame(frame);
      window.clearInterval(timer);
      stop();
    };
  }, [scanning, slug, onCode]);
  return (
    <div className="space-y-2">
      <Button
        type="button"
        variant="outline"
        onClick={() => {
          setError("");
          setScanning(!scanning);
        }}
      >
        {scanning ? m.meeting_stop() : m.meeting_scan()}
      </Button>
      {scanning && (
        <video
          ref={video}
          className="w-full max-w-sm rounded-md"
          muted
          playsInline
          aria-label={m.meeting_scan()}
        />
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

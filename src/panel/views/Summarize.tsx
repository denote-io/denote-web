import { READ_ORIGINS } from "../../lib/document.ts";
import type { Connection } from "../App.tsx";
import type { SummarizeProps } from "../components/SourceForm.tsx";
import type { ActiveSource } from "../useActiveSource.ts";
import { SummarizeDocument } from "./SummarizeDocument.tsx";
import { SummarizeVideo } from "./SummarizeVideo.tsx";

function Offline({ connection, onOpenSettings }: { connection: Connection; onOpenSettings: () => void }) {
  return (
    <section className="section">
      <p className="notice" data-tone="error">
        {connection.message || "Checking the companion…"}
      </p>
      <button type="button" className="btn" onClick={onOpenSettings}>
        Open settings
      </button>
    </section>
  );
}

export function Summarize({
  source,
  onOpenSettings,
  ...props
}: SummarizeProps & { source: ActiveSource; onOpenSettings: () => void }) {
  if (source.kind === "none") {
    return (
      <div className="empty">
        <p className="empty-title">Open a video, page or PDF</p>
        <p>
          This panel summarizes YouTube videos, web pages and PDFs open in Chrome. Your saved notes are always in the
          Library tab.
        </p>
      </div>
    );
  }
  if (source.kind === "youtube") {
    return (
      <div className="empty">
        <p className="empty-title">Open a video</p>
        <p>On YouTube the panel summarizes videos. Pick one to start; your saved notes are in the Library tab.</p>
      </div>
    );
  }
  if (source.kind === "hidden") {
    return (
      <div className="empty">
        <p className="empty-title">Allow Denote to read pages</p>
        <p>Chrome asks once. Denote reads a page only when you press Summarize, and nothing leaves this computer unless you chose a cloud model.</p>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() =>
            void chrome.permissions.request({ origins: READ_ORIGINS }).catch((error: Error) =>
              console.error("[denote-web] Permission request failed:", error),
            )
          }
        >
          Allow reading pages
        </button>
      </div>
    );
  }

  const offline = props.connection.state !== "ok" && <Offline connection={props.connection} onOpenSettings={onOpenSettings} />;
  if (source.kind === "video") {
    return (
      <>
        <SummarizeVideo key={source.video.id} video={source.video} {...props} />
        {offline}
      </>
    );
  }
  return (
    <>
      <SummarizeDocument key={source.url} tabId={source.tabId} url={source.url} title={source.title} pdf={source.pdf} {...props} />
      {offline}
    </>
  );
}

import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ApiError, getExample } from "../api";
import CaseBadge from "../components/CaseBadge";
import ElapsedTimer from "../components/ElapsedTimer";
import JobResult from "../components/JobResult";
import type { ResultUrls } from "../components/JobResult";
import { example, exampleDate } from "../example";
import type { ExampleRecord } from "../example";
import { report } from "../report";

const UNAVAILABLE = "Example not available yet";

type UrlState =
  | { kind: "loading" }
  | { kind: "ready"; urls: ResultUrls }
  | { kind: "error"; message: string };

export default function ExamplePage() {
  return (
    <>
      <h1>Example result</h1>
      {example ? (
        <>
          <p>
            A real run of the cloud pipeline on one ATLAS scan: the 3D viewer
            with the liver and tumor overlay, the volume summary, how long each
            processing step took, and the files to download.
          </p>
          <RecordedExample ex={example} />
        </>
      ) : (
        <p className="note" role="status">
          {UNAVAILABLE}. <Link to="/upload">Upload your own scan</Link> in the
          meantime.
        </p>
      )}
    </>
  );
}

function RecordedExample({ ex }: { ex: ExampleRecord }) {
  const [state, setState] = useState<UrlState>({ kind: "loading" });

  useEffect(() => {
    let active = true;
    getExample()
      .then((r) => {
        if (active) {
          setState({
            kind: "ready",
            urls: {
              inputUrl: r.input_url,
              maskUrl: r.mask_url,
              uncertaintyUrl: r.uncertainty_url,
            },
          });
        }
      })
      .catch((e) => {
        if (!active) return;
        const notYet = e instanceof ApiError && e.status === 404;
        setState({
          kind: "error",
          message: notYet
            ? `${UNAVAILABLE}.`
            : e instanceof ApiError
              ? e.message
              : "Something went wrong.",
        });
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <section>
      <p className="note">
        Recorded example run on {exampleDate(ex)} (case im4, not seen during
        training)
      </p>
      <div className="job-head">
        <div className="job-file">
          <strong>{ex.filename}</strong>
          <CaseBadge filename={ex.filename} />
        </div>
        <ElapsedTimer job={ex} />
      </div>
      <JobResult
        job={ex}
        urls={state.kind === "ready" ? state.urls : null}
        breakdownOpen
        summaryWithoutUrls
        unavailable={
          state.kind === "loading" ? (
            <p>Loading example...</p>
          ) : state.kind === "error" ? (
            <p className="error" role="alert">
              {state.message}
            </p>
          ) : null
        }
        inputDownloadLabel="Download sample input (im4.nii.gz)"
        downloadsHint={
          <>
            <p className="muted">
              im4 is from the ATLAS 2023 dataset ({report.dataset.licence});{" "}
              <Link to="/dataset">see the Dataset page</Link>. Citation:{" "}
              {report.dataset.citation.text}{" "}
              <a
                href={report.dataset.citation.doi}
                target="_blank"
                rel="noreferrer"
              >
                {report.dataset.citation.doi}
              </a>
            </p>
            <p className="muted">
              Upload this file to watch the pipeline run live.{" "}
              <Link to="/upload">Go to upload</Link>
            </p>
          </>
        }
      />
    </section>
  );
}

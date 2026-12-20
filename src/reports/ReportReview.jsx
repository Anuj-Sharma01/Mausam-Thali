import { useState } from "react";
import { Icon } from "../ui";
import "./review.css";

export function ReportInput({ importer }) {
  const [mode, setMode] = useState("text");
  const [over, setOver] = useState(false);
  const [consent, setConsent] = useState(false);
  const {
    load,
    issue,
    stage,
    retryable,
    retry,
    cancel,
    clear,
    ticket,
    remove,
  } = importer;
  const cloud = mode === "cloud";
  const disabled = Boolean(stage) || (cloud && (!consent || !!ticket));
  function start(file) {
    if (disabled) return;
    if (file) load(file, mode, consent);
    else retry(mode, consent);
    setConsent(false);
  }
  return (
    <div className="reportInput stack">
      <h2>Import a lab report</h2>
      <label>
        Processing method
        <select
          value={mode}
          disabled={!!stage}
          onChange={(e) => {
            setMode(e.target.value);
            setConsent(false);
          }}
        >
          <option value="text">Local · digital PDF or CSV</option>
          <option value="ocr">Local OCR · scans and photos</option>
          <option value="cloud" disabled={!importer.cloudEnabled}>
            AWS Textract ·{" "}
            {importer.cloudEnabled
              ? "confirm upload below"
              : "requires setup, sign-in and consent"}
          </option>
        </select>
      </label>
      {!importer.cloudEnabled && (
        <small className="chip">Local processing (no cloud upload)</small>
      )}
      {cloud ? (
        <label className="notice">
          <input
            type="checkbox"
            checked={consent}
            disabled={!!stage}
            onChange={(e) => setConsent(e.target.checked)}
          />{" "}
          I consent to uploading this document to private S3 for AWS Textract.
          The app requests removal after processing. Abandoned uploads expire
          under a one-day lifecycle rule. Textract retains results for seven
          days. CSV stays local.
        </label>
      ) : (
        <small>
          Processed on this device. Choose local OCR for scanned PDFs or photos.
          OCR reads English text and may misread digits.
        </small>
      )}
      <label
        className={over ? "drop over" : "drop"}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          if (e.dataTransfer.files.length) start(e.dataTransfer.files[0]);
        }}
      >
        <Icon name="upload" size={32} />
        {cloud
          ? "Choose a report for cloud processing"
          : "Drop a report or tap to choose"}
        <input
          type="file"
          disabled={disabled}
          accept=".pdf,.jpg,.jpeg,.png,.csv"
          onChange={(e) => {
            if (e.target.files.length) start(e.target.files[0]);
            e.target.value = "";
          }}
        />
        <br />
        <small>
          PDF, JPG or PNG · up to 8 MB and 10 pages · CSV up to 16 KB
        </small>
      </label>
      {stage && (
        <div className="stack">
          <span role="status">{stage}</span>
          <progress aria-label="Report processing" />
          <button type="button" onClick={cancel}>
            Cancel processing
          </button>
        </div>
      )}
      {issue && (
        <div role="alert" className="notice">
          {issue}
        </div>
      )}
      {!stage && (
        <div className="row">
          {retryable && (
            <button disabled={disabled} onClick={() => start()}>
              Retry with selected method
            </button>
          )}
          <button
            onClick={() => {
              setConsent(false);
              clear();
            }}
          >
            Clear report & enter manually
          </button>
          {ticket && <button onClick={remove}>Retry cloud deletion</button>}
        </div>
      )}
      {ticket && !stage && (
        <small role="alert">
          Cloud removal is not yet confirmed. Retry before leaving this tab.
        </small>
      )}
    </div>
  );
}
export function Evidence({ index, field, unit, current }) {
  const uncertain =
    field.warning ||
    field.rows.some(
      (r) => r.source === "Tesseract.js" || r.source === "AWS Textract",
    );
  return (
    <tr id={"evidence-" + index} className="reportEvidence">
      <td colSpan={4}>
        <div className={uncertain ? "reportTrace check" : "reportTrace"}>
          <strong>
            {field.warning ||
              (uncertain
                ? "Verify OCR against your report"
                : "Compare with the original")}
          </strong>
          {field.rows.map((r, i) => (
            <div key={i}>
              <small>
                {r.source}
                {r.page ? " · Page " + r.page : ""}
                {r.confidence != null
                  ? " · OCR confidence " + r.confidence.toFixed(1) + "%"
                  : ""}
              </small>
              <blockquote dir="auto">{r.text}</blockquote>
              <small>
                Read {r.raw ?? "—"} {r.unit ?? ""}
                {r.converted ? " → " + field.value + " " + unit : ""} · Report
                range {r.range || "not identified"}
              </small>
            </div>
          ))}
          {current != null && current !== field.value && (
            <b>
              Manually edited · {current} {unit}
            </b>
          )}
        </div>
      </td>
    </tr>
  );
}

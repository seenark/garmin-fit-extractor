import { useState } from "react";

import { formatFileSize } from "../lib/formatters";
import { useOffline } from "../lib/offline";
import { validateFiles } from "../lib/upload-validation";

interface UploadDropzoneProps {
  files: File[];
  disabled: boolean;
  onFilesChange: (files: File[]) => void;
  onSubmit: () => void;
}

export function UploadDropzone({
  files,
  disabled,
  onFilesChange,
  onSubmit,
}: UploadDropzoneProps) {
  const [dragging, setDragging] = useState(false);
  const { offline, reason } = useOffline();
  const errors = files.length > 0 ? validateFiles(files) : [];

  function accept(incoming: FileList | File[]) {
    onFilesChange(Array.from(incoming));
  }

  return (
    <section className="card upload-card" aria-labelledby="upload-card-title">
      <div className="section-heading">
        <div>
          <h2 id="upload-card-title">เลือกไฟล์ FIT หรือ ZIP</h2>
          <p className="section-note">
            ลากไฟล์มาวางที่นี่ หรือกดเลือกไฟล์จากคอมพิวเตอร์ก็ได้
          </p>
        </div>
        <span className="selection-count" aria-live="polite">
          {files.length === 0
            ? "ยังไม่ได้เลือกไฟล์"
            : `${files.length} ไฟล์ที่เลือก`}
        </span>
      </div>

      <label
        className={`dropzone${dragging ? " dragging" : ""}`}
        data-testid="upload-dropzone"
        aria-disabled={disabled}
        onDragEnter={(event) => {
          event.preventDefault();
          if (!disabled) setDragging(true);
        }}
        onDragOver={(event) => event.preventDefault()}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          if (!disabled && !offline) accept(event.dataTransfer.files);
        }}
      >
        <input
          className="file-input"
          aria-label="เลือกไฟล์ FIT หรือ ZIP"
          type="file"
          accept=".fit,.FIT,.zip,.ZIP"
          multiple
          disabled={disabled || offline}
          title={reason}
          onChange={(event) => {
            if (event.target.files) accept(event.target.files);
          }}
        />
        <svg
          className="dropzone-icon"
          viewBox="0 0 32 32"
          fill="none"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="1.6"
          aria-hidden="true"
        >
          <path d="M16 21V5m0 0-5 5m5-5 5 5" />
          <path d="M7 17v8h18v-8" />
        </svg>
        <span className="dropzone-title">ลากไฟล์ FIT หรือ ZIP มาวางที่นี่</span>
        <span className="dropzone-copy">หรือเลือกจากคอมพิวเตอร์</span>
        <span className="button secondary" aria-hidden="true">
          เลือกไฟล์
        </span>
      </label>

      {files.length > 0 ? (
        <ul className="file-list" aria-label="ไฟล์ที่เลือก">
          {files.map((file, index) => (
            <li key={`${file.name}-${file.size}-${index}`} data-testid="selected-file">
              <span className="file-name">
                {file.name} <span className="file-size">{formatFileSize(file.size)}</span>
              </span>
              <button
                className="remove-file"
                type="button"
                aria-label={`เอาไฟล์ ${file.name} ออก`}
                disabled={disabled || offline}
          title={reason}
                onClick={() =>
                  onFilesChange(files.filter((_, current) => current !== index))
                }
              >
                เอาออก
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {errors.length > 0 ? (
        <div className="inline-error" role="alert">
          <div>
            <strong>ตรวจสอบไฟล์ที่เลือก</strong>
            {errors.map((error) => (
              <div key={error}>{error}</div>
            ))}
          </div>
        </div>
      ) : null}

      <div className="upload-actions">
        <span className="section-note">FIT หรือ ZIP · 1–10 ไฟล์ · ไฟล์ไม่ว่างและไม่เกิน 20 MiB ต่อไฟล์</span>
        <button
          type="button"
          data-testid="upload-submit"
          disabled={disabled || offline || files.length === 0 || errors.length > 0}
          title={reason}
          aria-busy={disabled}
          onClick={onSubmit}
        >
          {disabled ? "กำลังอัปโหลด…" : "อัปโหลดไฟล์"}
        </button>
      </div>
    </section>
  );
}

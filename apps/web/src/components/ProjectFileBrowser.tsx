import { useMemo, useState } from "react";
import { ChevronDown, FileCode2, FileText, Folder, Search, X } from "lucide-react";

type ProjectFileEntry = { path: string; language?: string };
type Props = {
  files: ProjectFileEntry[];
  selectedPath: string;
  onSelect: (path: string) => void;
  disabled?: boolean;
};

function fileIcon(path: string) {
  const ext = path.split(".").pop()?.toLowerCase();
  return ["md", "txt", "json", "yml", "yaml", "toml"].includes(ext || "")
    ? <FileText size={14} />
    : <FileCode2 size={14} />;
}

export default function ProjectFileBrowser({ files, selectedPath, onSelect, disabled = false }: Props) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const selected = files.find(file => file.path === selectedPath);
  const filtered = useMemo(() => {
    const term = query.trim().toLocaleLowerCase();
    return [...files]
      .filter(file => !term || file.path.toLocaleLowerCase().includes(term) || (file.language || "").toLocaleLowerCase().includes(term))
      .sort((a, b) => a.path.localeCompare(b.path));
  }, [files, query]);
  const groups = useMemo(() => {
    const result = new Map<string, ProjectFileEntry[]>();
    for (const file of filtered) {
      const slash = file.path.lastIndexOf("/");
      const folder = slash < 0 ? "الملفات الرئيسية" : file.path.slice(0, slash);
      result.set(folder, [...(result.get(folder) || []), file]);
    }
    return [...result.entries()];
  }, [filtered]);

  return (
    <div className="project-file-browser" dir="auto">
      <button type="button" className="project-file-trigger" onClick={() => setOpen(value => !value)} disabled={disabled || !files.length} aria-expanded={open} aria-label="استعراض ملفات المشروع">
        <FolderOpenIcon />
        <span className="project-file-current">{selected?.path || "استعراض ملفات المشروع"}</span>
        <span className="project-file-count">{files.length}</span>
        <ChevronDown size={14} />
      </button>
      {open && (
        <div className="project-file-popover" role="dialog" aria-label="ملفات المشروع">
          <div className="project-file-search">
            <Search size={15} />
            <input autoFocus value={query} onChange={event => setQuery(event.target.value)} placeholder="ابحث باسم الملف أو المجلد…" aria-label="البحث في ملفات المشروع" />
            {query && <button type="button" onClick={() => setQuery("")} aria-label="مسح البحث"><X size={14} /></button>}
          </div>
          <div className="project-file-results">
            {!filtered.length ? <div className="project-file-empty">لا توجد ملفات مطابقة للبحث.</div> : groups.map(([folder, entries]) => (
              <section className="project-file-group" key={folder}>
                <div className="project-file-folder"><Folder size={13} /><span>{folder}</span><small>{entries.length}</small></div>
                {entries.map(file => (
                  <button type="button" key={file.path} className={file.path === selectedPath ? "project-file-item active" : "project-file-item"} onClick={() => { onSelect(file.path); setOpen(false); setQuery(""); }} title={file.path}>
                    {fileIcon(file.path)}
                    <span>{file.path.split("/").pop()}</span>
                    <small>{file.language || ""}</small>
                  </button>
                ))}
              </section>
            ))}
          </div>
          <div className="project-file-footer">إجمالي الملفات: {files.length} · النتائج: {filtered.length}</div>
        </div>
      )}
    </div>
  );
}

function FolderOpenIcon() {
  return <Folder size={16} aria-hidden="true" />;
}

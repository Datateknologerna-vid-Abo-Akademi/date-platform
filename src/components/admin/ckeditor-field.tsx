import * as React from "react";
import { translateAdminPhrase } from "@/features/admin/copy";
import { uploadFileToStorage } from "@/lib/uploads";

type Props = {
  name: string;
  defaultValue?: string;
  value?: string;
  onChange?: (html: string) => void;
  label?: string;
  minHeight?: number;
  compact?: boolean;
};

type EditorInstance = { getData(): string; setData(value: string): void };

type EditorBundle = {
  CKEditor: typeof import("@ckeditor/ckeditor5-react").CKEditor;
  ClassicEditor: typeof import("ckeditor5").ClassicEditor;
  plugins: NonNullable<import("ckeditor5").EditorConfig["plugins"]>;
  toolbar: string[];
};

interface UploadLoader {
  file: Promise<File>;
}

interface FileRepository {
  createUploadAdapter?: (loader: UploadLoader) => unknown;
}

class B2UploadAdapter {
  constructor(private readonly loader: UploadLoader) {}

  async upload(): Promise<{ default: string }> {
    const file = await this.loader.file;
    const url = await uploadEditorImage(file);
    return { default: url };
  }

  abort(): void {
    // The presigned PUT is short-lived; there is no long-running request to abort.
  }
}

function uploadAdapterPlugin(editor: {
  plugins: { get(name: string): FileRepository | undefined };
}) {
  const repository = editor.plugins.get("FileRepository");
  if (!repository) return;
  repository.createUploadAdapter = (loader) => new B2UploadAdapter(loader);
}

const ALLOWED_IMAGE_EXTENSIONS = new Set(["jpg", "jpeg", "png", "webp", "gif", "heic", "heif"]);

export function sanitizeImageExtension(filename: string): string {
  const baseName = filename.split(/[/\\]/).pop() ?? "";
  const dotIndex = baseName.lastIndexOf(".");
  if (dotIndex <= 0 || dotIndex === baseName.length - 1) return "png";
  const candidate = baseName.slice(dotIndex + 1).toLowerCase();
  return ALLOWED_IMAGE_EXTENSIONS.has(candidate) ? candidate : "png";
}

async function uploadEditorImage(file: File): Promise<string> {
  const extension = sanitizeImageExtension(file.name);
  const relativeKey = `editor/${crypto.randomUUID()}.${extension}`;
  const finalized = await uploadFileToStorage({
    scope: "editor",
    relativeKey,
    contentType: file.type,
    file,
    errors: {
      presign: translateAdminPhrase("Could not prepare the image upload."),
      put: translateAdminPhrase("Could not upload the image."),
      finalize: translateAdminPhrase("Could not confirm the image upload."),
    },
  });
  if (!finalized.url)
    throw new Error(translateAdminPhrase("The image upload did not return a public URL."));
  return finalized.url;
}

let editorBundlePromise: Promise<EditorBundle> | null = null;

function loadCKEditor(): Promise<EditorBundle> {
  if (import.meta.env.SSR) {
    return Promise.reject(new Error("CKEditor is only available in the browser."));
  }
  if (!editorBundlePromise) {
    editorBundlePromise = Promise.all([
      import("ckeditor5"),
      import("@ckeditor/ckeditor5-react"),
      import("ckeditor5/ckeditor5.css"),
    ])
      .then(([ck, react]) => ({
        CKEditor: react.CKEditor,
        ClassicEditor: ck.ClassicEditor,
        plugins: [
          ck.Essentials,
          ck.Paragraph,
          ck.Bold,
          ck.Italic,
          ck.Underline,
          ck.Strikethrough,
          ck.Code,
          ck.Subscript,
          ck.Superscript,
          ck.Highlight,
          ck.Heading,
          ck.List,
          ck.ListProperties,
          ck.TodoList,
          ck.BlockQuote,
          ck.Alignment,
          ck.Link,
          ck.AutoLink,
          ck.LinkImage,
          ck.Image,
          ck.ImageToolbar,
          ck.ImageCaption,
          ck.ImageStyle,
          ck.ImageInsert,
          ck.ImageInsertViaUrl,
          ck.ImageUpload,
          ck.ImageResize,
          ck.Table,
          ck.TableToolbar,
          ck.TableColumnResize,
          ck.TableCaption,
          ck.TableProperties,
          ck.TableCellProperties,
          ck.HorizontalLine,
          ck.RemoveFormat,
          ck.SourceEditing,
          ck.CodeBlock,
          ck.FontSize,
          ck.FontFamily,
          ck.FontColor,
          ck.FontBackgroundColor,
          ck.MediaEmbed,
          ck.SpecialCharacters,
          ck.FindAndReplace,
          ck.ShowBlocks,
          ck.Undo,
          ck.PasteFromOffice,
          ck.Autoformat,
          ck.Indent,
          ck.IndentBlock,
          uploadAdapterPlugin,
        ],
        toolbar: [
          "undo",
          "redo",
          "|",
          "heading",
          "|",
          "outdent",
          "indent",
          "|",
          "bold",
          "italic",
          "link",
          "underline",
          "strikethrough",
          "code",
          "subscript",
          "superscript",
          "highlight",
          "|",
          "alignment",
          "|",
          "codeBlock",
          "sourceEditing",
          "insertImage",
          "bulletedList",
          "numberedList",
          "todoList",
          "|",
          "blockQuote",
          "horizontalLine",
          "|",
          "fontSize",
          "fontFamily",
          "fontColor",
          "fontBackgroundColor",
          "mediaEmbed",
          "insertTable",
          "specialCharacters",
          "|",
          "findAndReplace",
          "showBlocks",
          "removeFormat",
        ],
      }))
      .catch((err) => {
        editorBundlePromise = null;
        throw err;
      });
  }
  return editorBundlePromise;
}

/**
 * CKEditor 5 field for admin content.
 *
 * The editor and its CSS are imported only when this component mounts, keeping
 * the public site out of the editor bundle. The submitted value remains in a
 * hidden input so the existing FormData-based server functions keep working.
 */
export function CkeditorField({
  name,
  defaultValue = "",
  value,
  onChange,
  label,
  minHeight = 260,
  compact = false,
}: Props) {
  const initial = React.useRef(value ?? defaultValue);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const editorRef = React.useRef<EditorInstance | null>(null);
  const onChangeRef = React.useRef(onChange);
  const [bundle, setBundle] = React.useState<EditorBundle | null>(null);
  const [html, setHtml] = React.useState(initial.current);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    loadCKEditor()
      .then((loaded) => {
        if (!cancelled) {
          setBundle(loaded);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setError(translateAdminPhrase("The editor could not be loaded."));
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  React.useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  React.useEffect(() => {
    if (value === undefined) return;
    initial.current = value;
    setHtml(value);
    if (inputRef.current) inputRef.current.value = value;
    if (editorRef.current && editorRef.current.getData() !== value) {
      editorRef.current.setData(value);
    }
  }, [value]);

  function update(next: string) {
    setHtml(next);
    if (inputRef.current) inputRef.current.value = next;
    onChangeRef.current?.(next);
  }

  const config = React.useMemo<import("ckeditor5").EditorConfig>(
    () => ({
      licenseKey: "GPL" as const,
      plugins: bundle?.plugins ?? [],
      toolbar: { items: bundle?.toolbar ?? [], shouldNotGroupWhenFull: true },
      alignment: {
        options: ["left", "center", "right", "justify"] as (
          | "left"
          | "center"
          | "right"
          | "justify"
        )[],
      },
      heading: {
        options: [
          {
            model: "paragraph",
            title: translateAdminPhrase("Paragraph"),
            class: "ck-heading_paragraph",
          },
          {
            model: "heading1",
            view: "h1",
            title: translateAdminPhrase("Heading 1"),
            class: "ck-heading_heading1",
          },
          {
            model: "heading2",
            view: "h2",
            title: translateAdminPhrase("Heading 2"),
            class: "ck-heading_heading2",
          },
          {
            model: "heading3",
            view: "h3",
            title: translateAdminPhrase("Heading 3"),
            class: "ck-heading_heading3",
          },
          {
            model: "heading4",
            view: "h4",
            title: translateAdminPhrase("Heading 4"),
            class: "ck-heading_heading4",
          },
        ],
      },
      list: {
        properties: { styles: true, startIndex: true, reversed: true },
      },
      image: {
        toolbar: [
          "imageTextAlternative",
          "|",
          "imageStyle:alignLeft",
          "imageStyle:alignRight",
          "imageStyle:alignCenter",
          "imageStyle:side",
          "|",
          "resizeImage",
          "linkImage",
        ],
        resizeUnit: "%" as const,
      },
      table: {
        contentToolbar: [
          "tableColumn",
          "tableRow",
          "mergeTableCells",
          "toggleTableCaption",
          "tableProperties",
          "tableCellProperties",
        ],
      },
      placeholder: translateAdminPhrase("Start writing, or paste from another document..."),
      menuBar: { isVisible: false },
    }),
    [bundle],
  );

  return (
    <div data-admin-tour="rich-editor" className={`ckeditor-field ${compact ? "is-compact" : ""}`}>
      {label ? <span className="admin-label">{label}</span> : null}
      <input ref={inputRef} type="hidden" name={name} value={html} />
      {error ? (
        <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          {error}
        </p>
      ) : null}
      {bundle ? (
        <div className="ckeditor-shell" style={{ ["--ck-min-height" as string]: `${minHeight}px` }}>
          <bundle.CKEditor
            editor={bundle.ClassicEditor}
            data={initial.current}
            config={config}
            onReady={(editor) => {
              const instance = editor as unknown as EditorInstance;
              editorRef.current = instance;
              if (instance.getData() !== initial.current) {
                instance.setData(initial.current);
              }
            }}
            onChange={(_, editor) => {
              if (editor) update(editor.getData());
            }}
          />
        </div>
      ) : (
        <div className="ckeditor-loading" style={{ minHeight }}>
          {translateAdminPhrase("Loading editor...")}
        </div>
      )}
    </div>
  );
}

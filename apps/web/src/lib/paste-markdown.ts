import type { TiptapEditorHTMLElement } from "@tiptap/core";
import type { EditorView } from "@tiptap/pm/view";

export function pasteMarkdown(
  view: EditorView,
  event: ClipboardEvent,
): boolean {
  // useEditor callbacks can retain a destroyed instance after recreation.
  const editor = (view.dom as TiptapEditorHTMLElement).editor;
  const clipboard = event.clipboardData;
  // Rich clipboard content and code retain their native paste behavior.
  if (
    !editor ||
    !editor.isEditable ||
    !clipboard ||
    clipboard.getData("text/html") ||
    editor.isActive("codeBlock") ||
    editor.isActive("code")
  ) {
    return false;
  }
  const text = clipboard.getData("text/plain");
  if (!text || !editor.markdown) return false;
  // Leave single URLs to the issue-link and video-embed paste handlers.
  if (/^https?:\/\/\S+$/i.test(text.trim())) return false;
  const document = editor.markdown.parse(text);
  const soleParagraph =
    document.content?.length === 1 && document.content[0].type === "paragraph"
      ? document.content[0]
      : undefined;
  const soleInline =
    soleParagraph?.content?.length === 1 ? soleParagraph.content[0] : undefined;
  // GFM autolinks such as www.youtube.com must reach specialized URL handlers.
  if (
    soleInline?.text === text.trim() &&
    soleInline.marks?.some((mark) => mark.type === "link")
  )
    return false;
  const hasFormatting = (nodes: typeof document.content): boolean =>
    (nodes ?? []).some(
      (node) =>
        (node.type !== "paragraph" && node.type !== "text") ||
        Boolean(node.marks?.length) ||
        hasFormatting(node.content),
    );
  // Native ProseMirror plain-text paste collapses runs of newlines.
  // Keep ordinary multiline text as explicit hard breaks, including empty
  // lines, instead of relying on the clipboard parser's paragraph splitting.
  // Markdown with actual structure or marks still uses the Markdown parser.
  const hasRichFormatting = (nodes: typeof document.content): boolean =>
    (nodes ?? []).some(
      (node) =>
        !["paragraph", "text", "hardBreak"].includes(node.type ?? "") ||
        Boolean(node.marks?.length) ||
        hasRichFormatting(node.content),
    );
  const normalized = text.replace(/\r\n?/g, "\n");
  const explicitMarkdownBreak = /(?: {2,}|\\)\n/.test(normalized);
  if (
    normalized.includes("\n") &&
    !explicitMarkdownBreak &&
    !hasRichFormatting(document.content)
  ) {
    const content = normalized.split("\n").flatMap((line, index) => [
      ...(index ? [{ type: "hardBreak" }] : []),
      ...(line ? [{ type: "text", text: line }] : []),
    ]);
    event.preventDefault();
    editor.commands.insertContent(content);
    return true;
  }
  if (!hasFormatting(document.content)) return false;
  event.preventDefault();
  editor.commands.insertContent(
    soleParagraph?.content ?? document.content ?? [],
  );
  return true;
}

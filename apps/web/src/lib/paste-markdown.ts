import type { TiptapEditorHTMLElement } from "@tiptap/core";
import type { EditorView } from "@tiptap/pm/view";

// Common Slack aliases used in captions. Unknown/custom emoji remain literal.
// No new runtime dependencies are needed.
const emojiAliases: Readonly<Record<string, string>> = {
  office: "🏢", telephone_receiver: "📞", computer: "💻",
  point_up: "☝️", point_up_2: "👆", round_pushpin: "📍",
  telephone: "☎️", phone: "☎️", email: "✉️", envelope: "✉️",
  house: "🏠", house_with_garden: "🏡", camera: "📷",
  camera_with_flash: "📸", movie_camera: "🎥", link: "🔗",
  sparkles: "✨", star: "⭐", heart: "❤️", white_check_mark: "✅",
  heavy_check_mark: "✔️", warning: "⚠️", information_source: "ℹ️",
  arrow_right: "➡️", arrow_down: "⬇️", arrow_forward: "▶️",
  calendar: "📆", date: "📅", clock: "🕒", memo: "📝",
  fire: "🔥", tada: "🎉", smile: "😄", blush: "😊",
  thumbs_up: "👍", thumbsup: "👍", "+1": "👍",
  thumbsdown: "👎", "-1": "👎", pray: "🙏", clap: "👏",
  wave: "👋", eyes: "👀", raised_hands: "🙌", muscle: "💪",
  x: "❌", red_circle: "🔴", green_circle: "🟢",
  blue_heart: "💙", white_heart: "🤍", yellow_heart: "💛",
  green_heart: "💚", black_heart: "🖤", broken_heart: "💔",
  moneybag: "💰", credit_card: "💳", gift: "🎁", bell: "🔔",
  sunny: "☀️", cloud: "☁️", umbrella: "☔",
  seedling: "🌱", herb: "🌿", evergreen_tree: "🌲",
  cherry_blossom: "🌸", tulip: "🌷", rose: "🌹",
  flag_jp: "🇯🇵", jp: "🇯🇵", flag_ph: "🇵🇭", ph: "🇵🇭",
};
const tones: Readonly<Record<string, string>> = {
  "2": "🏻", "3": "🏼", "4": "🏽", "5": "🏾", "6": "🏿",
};
const toneCapable = new Set([
  "point_up", "point_up_2", "thumbs_up", "thumbsup", "+1", "thumbsdown",
  "-1", "pray", "clap", "wave", "raised_hands", "muscle",
]);

function expandEmojiShortcodes(text: string): string {
  return text.replace(
    /https?:\/\/[^\s<>]+|www\.[^\s<>]+|\\:[a-z0-9_+-]+:|:([a-z0-9_+-]+):(?::skin-tone-([2-6]):)?/gi,
    (match, name: string | undefined, tone: string | undefined) => {
      if (!name || !Object.hasOwn(emojiAliases, name)) return match;
      const emoji = emojiAliases[name];
      if (!tone) return emoji;
      return toneCapable.has(name)
        ? emoji.replace(/\uFE0F/g, "") + tones[tone]
        : match;
    },
  );
}

// Normalize supported emoji representations without flattening rich HTML.
// The native ProseMirror paste pipeline still parses the resulting content.
function normalizeRichClipboard(html: string): string | null {
  const template = document.createElement("template");
  template.innerHTML = html;
  let changed = false;
  for (const image of template.content.querySelectorAll("img[alt]")) {
    const alt = image.getAttribute("alt") ?? "";
    if (!/^:[a-z0-9_+-]+:(?::skin-tone-[2-6]:)?$/i.test(alt)) continue;
    const emoji = expandEmojiShortcodes(alt);
    if (emoji === alt || image.closest("a, code, pre")) continue;
    image.replaceWith(document.createTextNode(emoji));
    changed = true;
  }
  const walker = document.createTreeWalker(template.content, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.parentElement?.closest("a, code, pre, script, style, textarea")) continue;
    const value = node.nodeValue ?? "";
    const expanded = expandEmojiShortcodes(value);
    if (expanded === value) continue;
    node.nodeValue = expanded;
    changed = true;
  }
  return changed ? template.innerHTML : null;
}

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
    editor.isActive("codeBlock") ||
    editor.isActive("code")
  ) {
    return false;
  }
  const html = clipboard.getData("text/html");
  if (html) {
    const normalizedHtml = normalizeRichClipboard(html);
    if (!normalizedHtml) return false;
    if (!view.pasteHTML(normalizedHtml)) return false;
    event.preventDefault();
    return true;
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
  const normalized = expandEmojiShortcodes(text.replace(/\r\n?/g, "\n"));
  const explicitMarkdownBreak = /(?: {2,}|\\)\n/.test(normalized);
  if (
    (normalized.includes("\n") || normalized !== text) &&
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
  const expandNodes = (nodes: typeof document.content): void => {
    for (const node of nodes ?? []) {
      if (node.type === "codeBlock" || node.marks?.some((mark) =>
        mark.type === "code" || mark.type === "link"
      )) continue;
      if (node.type === "text" && node.text) node.text = expandEmojiShortcodes(node.text);
      expandNodes(node.content);
    }
  };
  expandNodes(document.content);
  event.preventDefault();
  editor.commands.insertContent(
    soleParagraph?.content ?? document.content ?? [],
  );
  return true;
}

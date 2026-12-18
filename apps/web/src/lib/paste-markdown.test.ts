import { Editor } from "@tiptap/core";
import TaskItem from "@tiptap/extension-task-item";
import TaskList from "@tiptap/extension-task-list";
import { Markdown } from "@tiptap/markdown";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { pasteMarkdown } from "./paste-markdown";
import { SafeHardBreak } from "../../../../packages/editor/src/safe-hard-break";

let editor: Editor;
afterEach(() => {
  editor?.destroy();
  vi.unstubAllGlobals();
});
function setup(content = "") {
  // jsdom does not implement ClipboardEvent. ProseMirror's pasteHTML
  // constructs a synthetic event when called without an event argument.
  if (typeof ClipboardEvent === "undefined") {
    vi.stubGlobal("ClipboardEvent", class extends Event {
      readonly clipboardData = null;
    });
  }
  editor = new Editor({
    extensions: [
      StarterKit.configure({ hardBreak: false, trailingNode: false }),
      SafeHardBreak,
      TaskList,
      TaskItem.configure({ nested: true }),
      Markdown.configure({ markedOptions: { breaks: true, gfm: true } }),
    ],
    content,
    contentType: "markdown",
  });
}
function clipboard(text: string, html = "") {
  return {
    clipboardData: {
      getData: (type: string) => (type === "text/html" ? html : text),
    },
    preventDefault: vi.fn(),
  } as unknown as ClipboardEvent;
}
describe("Markdown paste and edit round trips", () => {
  it.each([
    "**Provide a staff-only interface.**",
    "- [ ] **Bold task**\n- [x] *Done*",
    "# Heading\n\n**Bold** and [link](https://example.com)",
  ])("preserves formatting in %s", (markdown) => {
    setup();
    expect(pasteMarkdown(editor.view, clipboard(markdown))).toBe(true);
    const saved = editor.getMarkdown();
    expect(saved).not.toContain("\\*");
    expect(editor.getHTML()).toContain("<strong>");
    editor.commands.setContent(saved, { contentType: "markdown" });
    expect(editor.getMarkdown()).toBe(saved);
    expect(editor.getHTML()).toContain("<strong>");
  });
  it("inserts inline formatting inside the existing paragraph", () => {
    setup("Hello world");
    editor.commands.setTextSelection(7);
    expect(pasteMarkdown(editor.view, clipboard("**bold** "))).toBe(true);
    expect(editor.getHTML()).toBe("<p>Hello <strong>bold</strong> world</p>");
  });
  it.each([
    "www.youtube.com/watch?v=video",
    "youtube.com/watch?v=video",
    "www.example.com/issue/TEST-1",
  ])("leaves %s to URL handlers", (url) => {
    setup();
    const event = clipboard(url);
    expect(pasteMarkdown(editor.view, event)).toBe(false);
    expect(event.preventDefault).not.toHaveBeenCalled();
  });
  it("leaves rich text, plain text and code-block pastes alone", () => {
    setup();
    expect(
      pasteMarkdown(
        editor.view,
        clipboard("**literal**", "<p>**literal**</p>"),
      ),
    ).toBe(false);
    expect(pasteMarkdown(editor.view, clipboard("plain text"))).toBe(false);
    expect(
      pasteMarkdown(
        editor.view,
        clipboard("https://youtube.com/watch?v=video"),
      ),
    ).toBe(false);
    editor.commands.setCodeBlock();
    expect(pasteMarkdown(editor.view, clipboard("**literal**"))).toBe(false);
  });
  it("leaves formatted text literal inside inline code", () => {
    setup("`literal`");
    editor.commands.setTextSelection(4);
    expect(editor.isActive("code")).toBe(true);
    const event = clipboard("**bold**");
    expect(pasteMarkdown(editor.view, event)).toBe(false);
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(editor.getHTML()).toBe("<p><code>literal</code></p>");
  });
  it.each(["line  \nbreak", "line\\\nbreak"])(
    "preserves explicit hard breaks in %s",
    (markdown) => {
      setup();
      expect(pasteMarkdown(editor.view, clipboard(markdown))).toBe(true);
      expect(editor.getHTML()).toBe("<p>line<br>break</p>");
    },
  );
  it("preserves Japanese caption line breaks and full-width indentation", () => {
    setup();
    const caption = "「金沢に生きる家」\n\n\n　自然な光と暮らし。\n📍 石川県\n#金沢の家づくり";
    expect(pasteMarkdown(editor.view, clipboard(caption))).toBe(true);
    const html = editor.getHTML();
    expect(html).toContain("「金沢に生きる家」<br><br><br>　自然な光と暮らし。<br>📍 石川県<br>#金沢の家づくり");
    const saved = editor.getMarkdown();
    expect(saved).toContain("<br><br><br>");
    editor.commands.setContent(saved, { contentType: "markdown" });
    expect(editor.getHTML()).toBe(html);
    expect(editor.getMarkdown()).toBe(saved);
  });
  it("keeps consecutive breaks in plain text with Windows newlines", () => {
    setup();
    expect(pasteMarkdown(editor.view, clipboard("first\r\n\r\n\r\nlast"))).toBe(true);
    expect(editor.getHTML()).toBe("<p>first<br><br><br>last</p>");
  });
  it("expands Slack caption aliases without losing layout or Unicode emoji", () => {
    setup();
    const caption = ":office: 金沢\n\n:telephone_receiver: 076-267-8008\n:computer: @hosokawa_official\n:point_up: HP\n:round_pushpin: 石川県 ✨";
    expect(pasteMarkdown(editor.view, clipboard(caption))).toBe(true);
    const html = editor.getHTML();
    expect(html).toContain("🏢 金沢<br><br>📞 076-267-8008<br>💻 @hosokawa_official<br>☝️ HP<br>📍 石川県 ✨");
    editor.commands.setContent(editor.getMarkdown(), { contentType: "markdown" });
    expect(editor.getHTML()).toBe(html);
  });
  it("expands a standalone shortcode and supported Slack skin tone", () => {
    setup();
    expect(pasteMarkdown(editor.view, clipboard(":thumbsup::skin-tone-4:"))).toBe(true);
    expect(editor.getText()).toBe("👍🏽");
  });
  it("keeps unknown shortcode, URL and code content literal", () => {
    setup();
    expect(pasteMarkdown(editor.view, clipboard("**:office:** :custom_company: \x60:office:\x60 https://example.com/:office:"))).toBe(true);
    expect(editor.getHTML()).toContain("<strong>🏢</strong>");
    expect(editor.getHTML()).toContain(":custom_company:");
    expect(editor.getHTML()).toContain("<code>:office:</code>");
    const container = document.createElement("div");
    container.innerHTML = editor.getHTML();
    // GFM strips terminal punctuation from bare autolinks; compare the
    // complete visible URL and verify its href against the native parser.
    expect(container.textContent).toContain("https://example.com/:office:");
    const baseline = editor.markdown!.parse("https://example.com/:office:");
    const link = baseline.content?.[0]?.content?.find((node) =>
      node.marks?.some((mark) => mark.type === "link"),
    )?.marks?.find((mark) => mark.type === "link");
    expect(link?.attrs?.href).toBeDefined();
    expect(container.querySelector("a")?.getAttribute("href")).toBe(link?.attrs?.href);
  });
  it("normalizes rich clipboard emojis without flattening supported HTML", () => {
    setup();
    const html = '<p><strong>株式会社</strong><br><img alt=":office:" src="https://example.com/office.png"> 金沢<br><br>:telephone_receiver: 076</p><p><a href="https://example.com">HP</a> 📍</p>';
    expect(pasteMarkdown(editor.view, clipboard("caption", html))).toBe(true);
    const pasted = editor.getHTML();
    expect(pasted).toContain("<strong>株式会社</strong><br>🏢 金沢<br><br>📞 076");
    expect(pasted).toContain('href="https://example.com"');
    expect(pasted).toContain("📍");
    editor.commands.setContent(editor.getMarkdown(), { contentType: "markdown" });
    expect(editor.getHTML()).toBe(pasted);
  });
  it("leaves unchanged Notion-style HTML to the native rich paste path", () => {
    setup();
    const event = clipboard("Heading\n📍 text", "<h2>Heading</h2><p>📍 <strong>text</strong></p>");
    expect(pasteMarkdown(editor.view, event)).toBe(false);
    expect(event.preventDefault).not.toHaveBeenCalled();
    editor.view.pasteHTML("<h2>Heading</h2><p>📍 <strong>text</strong></p>");
    expect(editor.getHTML()).toContain("<h2>Heading</h2><p>📍 <strong>text</strong></p>");
  });
  it("does not unescape deliberately literal Markdown on load", () => {
    setup("\\*\\*literal\\*\\*");
    expect(editor.getHTML()).not.toContain("<strong>");
    expect(editor.getMarkdown()).toContain("\\*");
  });
});

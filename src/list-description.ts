/**
 * A person list's description written by the research's agent (spec 190 W4, N3; `description.text` of the list):
 * rendered with only the marks the research allows and nothing else. Everything is escaped first; only these come
 * back as markup:
 *   - a line `## …`: a subheading (exactly two `#`; `#`, `###` and deeper stay plain text);
 *   - lines `- …`: a bulleted list (a line without the dash continues the item);
 *   - `**bold**` and `*italic*`;
 *   - a blank line: a paragraph; `\n` inside one: a line break;
 *   - a line that is only `![caption](I0123)`: a picture of the tree's own material, through `image` (an id the
 *     app does not know, or an address there, shows its caption as plain text; a picture inside a line is text).
 * Never a link: an inline link `[x](y)`, a reference link `[x][1]` with its `[1]: …` line, an autolink `<…>`, a bare
 * address or domain (`https://…`, `www.…`, `example.com`) all stay text, as written. The app never trusts that the
 * research refused them: an agent's text reaches the screen, the gift and print only through here (1220, 492).
 */

/** The longest description shown (the research's own limit, code points). */
export const LIST_DESCRIPTION_MAX = 20_000;

/** A picture's id in the research (`I…`, the material of the tree). */
const IMAGE_ID = /^I\d{1,8}$/;
/** A line that is only a picture. */
const IMAGE_LINE = /^!\[([^\]\n]{0,200})\]\(\s*([^)\s]*)\s*\)$/;
const HEADING = /^##\s+(.*?)\s*$/;
const BULLET = /^\s*-\s+(.*)$/;
/** An address a picture may come from: the app's own data or object URLs of an image. */
const SAFE_SRC = /^(?:data:image\/(?:png|jpe?g|gif|webp|avif);base64,[A-Za-z0-9+/=\s]+|blob:[^\s"'<>]+)$/i;

export interface ListDescriptionImage {
    /** The picture itself (a data: or blob: URL of an image; anything else is not shown). */
    src: string;
}

export interface ListDescriptionOptions {
    /** The tree's material by the research's id (null: not known here). */
    image?: (id: string) => ListDescriptionImage | null;
    /** The heading level of `## …` (default 4). */
    headingLevel?: number;
}

function esc(text: string): string {
    return text
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** Bold, then italic, on escaped text: `*` opens before a non-space and closes after one, never inside a word. */
function inline(text: string): string {
    return esc(text)
        .replace(/\*\*(?=\S)([^*]+?)\*\*/g, '<strong>$1</strong>')
        .replace(/(^|[^*\p{L}\p{N}])\*(?=[^\s*])([^*\n]*?[^\s*])\*(?![*\p{L}\p{N}])/gu, '$1<em>$2</em>');
}

/** Control characters other than a newline and a tab are dropped (as the research refuses them). */
function clean(text: string): string {
    // eslint-disable-next-line no-control-regex
    return text.normalize('NFC').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '');
}

/** The description as HTML (only the marks above), '' for an empty one. */
export function listDescriptionHtml(text: string, options: ListDescriptionOptions = {}): string {
    const level = Math.min(Math.max(options.headingLevel ?? 4, 1), 6);
    const all = [...clean(text ?? '')];
    const body = all.length > LIST_DESCRIPTION_MAX ? all.slice(0, LIST_DESCRIPTION_MAX).join('') : all.join('');
    const out: string[] = [];
    let para: string[] = [];
    let items: string[][] = [];
    const flushPara = (): void => {
        if (para.length > 0) out.push(`<p>${para.map(inline).join('<br>')}</p>`);
        para = [];
    };
    const flushList = (): void => {
        if (items.length > 0) out.push(`<ul>${items.map(it => `<li>${it.map(inline).join('<br>')}</li>`).join('')}</ul>`);
        items = [];
    };
    for (const raw of body.split('\n')) {
        const line = raw.trim();
        if (!line) {
            flushPara();
            flushList();
            continue;
        }
        const heading = HEADING.exec(line);
        if (heading) {
            flushPara();
            flushList();
            if (heading[1]) out.push(`<h${level} class="list-desc__head">${inline(heading[1])}</h${level}>`);
            continue;
        }
        const pic = IMAGE_LINE.exec(line);
        if (pic) {
            flushPara();
            flushList();
            const caption = pic[1].trim();
            const id = pic[2];
            const img = IMAGE_ID.test(id) ? options.image?.(id) ?? null : null;
            if (img && SAFE_SRC.test(img.src)) {
                out.push(`<figure class="list-desc__fig"><img src="${esc(img.src)}" alt="${esc(caption)}" loading="lazy">`
                    + `${caption ? `<figcaption>${esc(caption)}</figcaption>` : ''}</figure>`);
            } else if (caption) {
                out.push(`<p class="list-desc__fig-missing">${esc(caption)}</p>`);
            }
            continue;
        }
        const bullet = BULLET.exec(raw);
        if (bullet) {
            flushPara();
            items.push([bullet[1].trim()]);
        } else if (items.length > 0) {
            items[items.length - 1].push(line);
        } else {
            para.push(line);
        }
    }
    flushPara();
    flushList();
    return out.join('');
}

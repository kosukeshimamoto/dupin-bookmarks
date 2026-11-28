import { DupinError, exec, files } from 'dupin';
import type { Action, Actions, CatalogueItem, ItemsContext, ItemsResult, Json } from 'dupin';

// The `chrome-bookmarks` scope is Chrome's data folder, ~/Library/Application Support/Google/Chrome.
const CHROME = 'chrome-bookmarks';
// The `safari-bookmarks` profile has plutil write ~/Library/Safari/Bookmarks.plist out as XML.
const SAFARI = 'safari-bookmarks';
const READ_LIMIT = 2 * 1024 * 1024;
// One answer may carry 500 items and 1 MiB of text; stop a part short of both.
const PART_ITEMS = 500;
const PART_BYTES = 900 * 1024;
const MAX_URL_BYTES = 2048;
const MAX_PREVIEW_BYTES = 280;
const CONSENT_CODES = new Set(['needs-consent', 'denied', 'revoked', 'os-denied', 'disabled']);
const SAFARI_ROOTS: Record<string, string> = {
	BookmarksBar: 'Favorites',
	BookmarksMenu: 'Bookmarks Menu',
	'com.apple.ReadingList': 'Reading List',
};

interface Profile {
	dir: string;
	name: string;
}

/** Where a bookmark comes from: Safari, or one Chrome profile. */
type Source = { browser: 'safari' } | { browser: 'chrome'; profile: Profile; tag: string };

interface Bookmark {
	key: string;
	title: string;
	url: string;
	folders: string[];
	/** Reading List items only. */
	added?: number;
	preview?: string;
}

interface ChromeNode {
	type?: string;
	name?: string;
	url?: string;
	guid?: string;
	id?: string;
	children?: ChromeNode[];
}

/** A Safari bookmark node as plutil writes it. */
interface SafariNode {
	WebBookmarkType?: string;
	WebBookmarkUUID?: string;
	Title?: string;
	URLString?: string;
	URIDictionary?: { title?: string };
	ReadingList?: { DateAdded?: string; PreviewText?: string };
	Children?: SafariNode[];
}

/** Why a source listed nothing, as a row that says what to do. */
class Setup {
	readonly item: CatalogueItem;
	constructor(item: CatalogueItem) {
		this.item = item;
	}
}

/**
 * The whole catalogue, a part at a time: the cursor is `<source index>:<bookmark offset>`, so
 * each part reads only the sources it lists from.
 */
export async function items(ctx: ItemsContext): Promise<ItemsResult> {
	const sources: (Source | Setup)[] = [];
	if (ctx.preferences.safari === true) sources.push({ browser: 'safari' });
	if (ctx.preferences.chrome === true) sources.push(...(await chromeSources(ctx.preferences.profiles === 'Last used profile')));
	if (ctx.preferences.safari !== true && ctx.preferences.chrome !== true) {
		sources.push(
			new Setup({
				id: 'setup/browsers',
				title: 'Choose the browsers to search',
				subtitle: 'Settings → Extensions → Bookmarks: turn on Safari, Chrome or both',
				icon: 'sf:gearshape',
			}),
		);
	}
	const tagged = sources.filter((source) => !(source instanceof Setup)).length > 1;
	const viaSource = ctx.preferences.openIn !== 'Default browser';
	const first = ctx.reason !== 'more';
	let [index, offset] = parseCursor(first ? null : ctx.cursor);

	const part: CatalogueItem[] = [];
	let bytes = 0;
	let setups = 0;
	for (; index < sources.length; index++, offset = 0) {
		const source = sources[index];
		const marks = source instanceof Setup ? source : await bookmarks(source, ctx.preferences.readingList !== false);
		const rows = marks instanceof Setup ? [marks.item] : marks;
		if (marks instanceof Setup) setups++;
		for (; offset < rows.length; offset++) {
			const mark = rows[offset];
			const item = 'id' in mark ? mark : row(mark, source as Source, viaSource, tagged);
			const size = utf8Length(JSON.stringify(item));
			if (part.length === PART_ITEMS || bytes + size > PART_BYTES) {
				return answer(part, first, { more: true, cursor: `${index}:${offset}` });
			}
			part.push(item);
			bytes += size;
		}
	}
	// A setup row goes once it's done, so ask again soon while one shows.
	return answer(part, first, { ttl: setups ? 30 : 600 });
}

/** The first part replaces the catalogue; each later part adds to the ones before it. */
function answer(part: CatalogueItem[], first: boolean, rest: { more?: boolean; cursor?: string; ttl?: number }): ItemsResult {
	return first ? { items: part, ...rest } : { type: 'update', append: part, ...rest };
}

export const actions: Actions = {
	async openInChrome(data: Json) {
		const { url, profile } = data as { url: string; profile: string };
		const result = await exec.run('open-in-chrome', { profile, url });
		if (result.code === 0) return { type: 'hide' };
		return { type: 'toast', text: `Couldn't open Chrome (open exited ${result.code ?? 'by a signal'})` };
	},
	async openInSafari(data: Json) {
		const { url } = data as { url: string };
		const result = await exec.run('open-in-safari', { url });
		if (result.code === 0) return { type: 'hide' };
		return { type: 'toast', text: `Couldn't open Safari (open exited ${result.code ?? 'by a signal'})` };
	},
};

function parseCursor(cursor: string | null): [number, number] {
	const match = cursor ? /^(\d+):(\d+)$/.exec(cursor) : null;
	return match ? [Number(match[1]), Number(match[2])] : [0, 0];
}

async function bookmarks(source: Source, readingList: boolean): Promise<Bookmark[] | Setup> {
	return source.browser === 'safari' ? safariBookmarks(readingList) : chromeBookmarks(source.profile);
}

/** Each Chrome profile as a source; none without Chrome, or until its folder may be read, which Dupin asks for. */
async function chromeSources(lastUsedOnly: boolean): Promise<Source[]> {
	let profiles: Profile[];
	try {
		profiles = await chromeProfiles(lastUsedOnly);
	} catch {
		return [];
	}
	const many = profiles.length > 1;
	return profiles.map((profile) => ({ browser: 'chrome', profile, tag: many ? profile.name : 'Chrome' }));
}

/** Chrome's profiles as Local State lists them, or the profile folders when it can't be read. */
async function chromeProfiles(lastUsedOnly: boolean): Promise<Profile[]> {
	let profiles: Profile[] = [];
	let lastUsed: string | undefined;
	try {
		const state = JSON.parse(await files.readText(CHROME, 'Local State', { limit: READ_LIMIT }));
		const cache: Record<string, { name?: string }> = state?.profile?.info_cache ?? {};
		profiles = Object.keys(cache).map((dir) => ({ dir, name: oneLine(cache[dir]?.name ?? '') || dir }));
		lastUsed = state?.profile?.last_used;
	} catch (error) {
		// Without a grant listing fails too; without Chrome, listing fails with `not-found`.
		if (error instanceof DupinError && CONSENT_CODES.has(error.code)) throw error;
	}
	if (profiles.length === 0) {
		const entries = await files.list(CHROME, undefined, { limit: 1000 });
		profiles = entries
			.filter((entry) => entry.kind === 'directory' && /^(Default|Profile \d+)$/.test(entry.name))
			.map((entry) => ({ dir: entry.name, name: entry.name }));
	}
	if (!lastUsedOnly) return profiles;
	const last = profiles.find((profile) => profile.dir === lastUsed) ?? profiles[0];
	return last ? [last] : [];
}

/** A profile's bookmarks in Chrome's order; none when it has no readable Bookmarks file. */
async function chromeBookmarks(profile: Profile): Promise<Bookmark[]> {
	let roots: Record<string, ChromeNode>;
	try {
		const contents = await files.read(CHROME, `${profile.dir}/Bookmarks`, { limit: READ_LIMIT });
		if (contents.truncated) return [];
		roots = JSON.parse(contents.text)?.roots ?? {};
	} catch {
		return [];
	}
	const found: Bookmark[] = [];
	const seen = new Set<string>();
	const walk = (node: ChromeNode, folders: string[]) => {
		if (node.type === 'url' && node.url && listable(node.url)) {
			let key = `${profile.dir}/${node.guid || node.id || found.length}`;
			while (seen.has(key)) key += '+';
			seen.add(key);
			found.push({ key, title: oneLine(node.name ?? '') || node.url, url: node.url, folders });
		}
		for (const child of node.children ?? []) walk(child, [...folders, oneLine(node.name ?? '')]);
	};
	for (const root of Object.values(roots)) {
		if (root && typeof root === 'object') walk(root, []);
	}
	return found;
}

/**
 * Safari's bookmarks, Favorites first, then the Reading List when it is wanted. What plutil writes
 * past 1 MiB is cut off; the bookmarks that arrived whole are kept, and the Reading List comes last.
 */
async function safariBookmarks(readingList: boolean): Promise<Bookmark[] | Setup> {
	let result;
	try {
		result = await exec.run(SAFARI);
	} catch {
		// Until plutil may run, Dupin asks for it above the rows.
		return [];
	}
	if (result.code !== 0) return /permission|not permitted/i.test(result.stderr ?? '') ? FULL_DISK_ACCESS : [];
	const root = parsePlist(result.stdout ?? '') as SafariNode | undefined;
	const children = root && typeof root === 'object' && Array.isArray(root.Children) ? root.Children : [];
	const found: Bookmark[] = [];
	const seen = new Set<string>();
	const walk = (node: SafariNode, folders: string[]) => {
		if (node.WebBookmarkType === 'WebBookmarkTypeLeaf' && node.URLString && listable(node.URLString)) {
			let key = `safari/${node.WebBookmarkUUID || found.length}`;
			while (seen.has(key)) key += '+';
			seen.add(key);
			const added = node.ReadingList?.DateAdded ? Date.parse(node.ReadingList.DateAdded) : NaN;
			found.push({
				key,
				title: oneLine(node.URIDictionary?.title ?? '') || node.URLString,
				url: node.URLString,
				folders,
				...(node.ReadingList ? { preview: oneLine(node.ReadingList.PreviewText ?? '') } : {}),
				...(Number.isFinite(added) ? { added } : {}),
			});
		}
		if (node.WebBookmarkType !== 'WebBookmarkTypeList') return;
		const name = folders.length ? oneLine(node.Title ?? '') : (SAFARI_ROOTS[node.Title ?? ''] ?? oneLine(node.Title ?? ''));
		for (const child of node.Children ?? []) walk(child, [...folders, name]);
	};
	const reading = (node: SafariNode) => node.Title === 'com.apple.ReadingList';
	// Favorites and folders first, then the Reading List, which can be long.
	for (const child of children.filter((node) => !reading(node))) walk(child, []);
	if (readingList) for (const child of children.filter(reading)) walk(child, []);
	return found;
}

/** Dupin can't ask for Full Disk Access, so one row says where to give it. */
const FULL_DISK_ACCESS = new Setup({
	id: 'setup/safari',
	title: 'Safari bookmarks need Full Disk Access for Dupin',
	subtitle: 'System Settings → Privacy & Security → Full Disk Access → turn on Dupin',
	icon: 'sf:lock.shield',
	detail: {
		markdown:
			'Full Disk Access lets Dupin, and the programs it runs for you, read all your protected data, such as Mail and Messages. Rather not? Turn off **Search Safari bookmarks** in Settings → Extensions → Bookmarks.',
	},
});

function row(mark: Bookmark, source: Source, viaSource: boolean, tagged: boolean): CatalogueItem {
	const web = /^https?:\/\//i.test(mark.url);
	const host = hostOf(mark.url);
	const inSource: Action | undefined =
		source.browser === 'chrome'
			? {
					title: `Open in Chrome (${clip(source.profile.name, 64)})`,
					run: 'openInChrome',
					data: { url: mark.url, profile: source.profile.dir },
				}
			: web
				? { title: 'Open in Safari', run: 'openInSafari', data: { url: mark.url } }
				: undefined;
	// Enter opens the bookmark in its own browser, or with `url` in the default browser.
	const openUrl = web && !viaSource;
	const actions: Action[] = [
		...(inSource ? [inSource] : []),
		...(viaSource && web ? [{ title: 'Open in Default Browser', open: mark.url }] : []),
		{ title: 'Copy URL', copy: mark.url },
	];

	const folder = mark.folders.at(-1);
	const tag = source.browser === 'safari' ? 'Safari' : source.tag;
	return {
		id: clip(mark.key, 128),
		title: clip(mark.title, 512),
		subtitle: clip(mark.url, 256),
		...(openUrl ? { url: mark.url } : {}),
		...(mark.added ? { time: mark.added } : {}),
		...(mark.preview ? { detail: { markdown: clip(mark.preview, MAX_PREVIEW_BYTES) } } : {}),
		keywords: [host, ...mark.folders.slice(-3)]
			.filter((word): word is string => Boolean(word))
			.map((word) => clip(word, 64)),
		accessories: [...(folder ? [{ text: clip(folder, 64) }] : []), ...(tagged ? [{ tag: clip(tag, 64) }] : [])],
		actions,
	};
}

type Plist = string | number | boolean | Plist[] | { [key: string]: Plist };

/**
 * An XML property list as plutil writes it. Data is dropped. Input cut short still gives what
 * arrived: open containers are closed where the text ends, and a value cut mid-way is dropped.
 */
function parsePlist(xml: string): Plist | undefined {
	type Open = { dict: Record<string, Plist>; key?: string } | { array: Plist[] };
	const stack: Open[] = [];
	let root: Plist | undefined;
	let leaf: string | undefined;
	let text = '';
	const add = (value: Plist) => {
		const top = stack.at(-1);
		if (!top) root ??= value;
		else if ('array' in top) top.array.push(value);
		else if (top.key !== undefined) {
			top.dict[top.key] = value;
			top.key = undefined;
		}
	};
	const close = () => {
		const top = stack.pop()!;
		add('array' in top ? top.array : top.dict);
	};
	const token = /<(\/?)([A-Za-z]+)[^>]*?(\/?)>|([^<]+)/g;
	for (const [, end, name, empty, chars] of xml.matchAll(token)) {
		if (chars !== undefined) {
			if (leaf) text += chars;
		} else if (name === 'dict' || name === 'array') {
			if (end) {
				if (stack.length) close();
			} else if (empty) add(name === 'dict' ? {} : []);
			else stack.push(name === 'dict' ? { dict: {} } : { array: [] });
		} else if (name === 'true' || name === 'false') {
			add(name === 'true');
		} else if (name === 'key' || name === 'string' || name === 'integer' || name === 'real' || name === 'date' || name === 'data') {
			if (empty) {
				if (name === 'key' || name === 'string') valueOf(name, '');
			} else if (!end) {
				leaf = name;
				text = '';
			} else if (leaf === name) {
				valueOf(name, entities(text));
				leaf = undefined;
			}
		}
	}
	function valueOf(name: string, value: string) {
		const top = stack.at(-1);
		if (name === 'key') {
			if (top && 'dict' in top) top.key = value;
		} else if (name === 'integer' || name === 'real') add(Number(value));
		else if (name === 'data') {
			if (top && 'dict' in top) top.key = undefined;
		} else add(value);
	}
	while (stack.length) close();
	return root;
}

function entities(text: string): string {
	return text.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (whole, name: string) => {
		const lower = name.toLowerCase();
		if (lower.startsWith('#x')) return String.fromCodePoint(parseInt(lower.slice(2), 16));
		if (lower.startsWith('#')) return String.fromCodePoint(Number(lower.slice(1)));
		return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[lower] ?? whole;
	});
}

function hostOf(url: string): string | undefined {
	return /^[a-z][a-z0-9+.-]*:\/\/([^/?#:]+)/i.exec(url)?.[1]?.replace(/^www\./i, '');
}

/**
 * One line Dupin accepts: control characters, such as a C1 byte from a garbled title, become
 * spaces, and invisible formatting characters, such as bidi overrides, are dropped.
 */
function oneLine(text: string): string {
	return text
		.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')
		.replace(/[­؜᠎​‎‏‪-‮⁠-⁤⁦-⁩﻿]/g, '')
		.replace(/\s+/g, ' ')
		.trim();
}

/** A URL worth listing: short enough, and nothing in it that would break the row. */
function listable(url: string): boolean {
	return utf8Length(url) <= MAX_URL_BYTES && oneLine(url) === url;
}

function utf8Length(text: string): number {
	let bytes = 0;
	for (const char of text) bytes += utf8Size(char);
	return bytes;
}

function utf8Size(char: string): number {
	const code = char.codePointAt(0) ?? 0;
	return code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
}

/** The text cut to at most `max` UTF-8 bytes, ending in an ellipsis when it was cut. */
function clip(text: string, max: number): string {
	if (utf8Length(text) <= max) return text;
	let out = '';
	let bytes = 0;
	for (const char of text) {
		const size = utf8Size(char);
		if (bytes + size > max - 3) break;
		out += char;
		bytes += size;
	}
	return `${out}…`;
}

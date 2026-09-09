/* SideMark for Zotero — renderer.js
 * Markdown -> HTML pipeline. Loaded into any chrome window (main window or note window).
 * Exposes window.MDNotesRenderer with:
 *   render(source) -> html string
 *   hydrate(container, noteDir) -> resolves images / wiki links that need filesystem access
 */
(function () {
	if (typeof window !== 'undefined' && window.MDNotesRenderer) {
		return;
	}

	const HTML_NS = 'http://www.w3.org/1999/xhtml';

	const BLOCK_RE = /MDNBLK(\d+)X/g;
	const MATH_RE = /MDNMATH(\d+)X/g;

	function esc(s) {
		return String(s)
			.replace(/&/g, '&amp;')
			.replace(/</g, '&lt;')
			.replace(/>/g, '&gt;')
			.replace(/"/g, '&quot;');
	}

	function extractCode(src, codeStash) {
		// fenced blocks (``` or ~~~), up to 3 spaces of indentation (CommonMark)
		src = src.replace(/^ {0,3}(?:```+|~~~+)[^\n]*\n[\s\S]*?^ {0,3}(?:```+|~~~+)[ \t]*$/gm, (m) => {
			codeStash.push(m);
			return '\nMDNBLK' + (codeStash.length - 1) + 'X\n';
		});
		// inline code spans
		src = src.replace(/(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/g, (m) => {
			codeStash.push(m);
			return 'MDNBLK' + (codeStash.length - 1) + 'X';
		});
		return src;
	}

	function extractMath(src, mathStash) {
		// display $$..$$
		src = src.replace(/\$\$([\s\S]+?)\$\$/g, (m, tex) => {
			mathStash.push({ tex: tex.trim(), display: true });
			return '\nMDNMATH' + (mathStash.length - 1) + 'X\n';
		});
		// \( .. \) and \[ .. \]
		src = src.replace(/\\\(([\s\S]+?)\\\)/g, (m, tex) => {
			mathStash.push({ tex: tex.trim(), display: false });
			return 'MDNMATH' + (mathStash.length - 1) + 'X';
		});
		src = src.replace(/\\\[([\s\S]+?)\\\]/g, (m, tex) => {
			mathStash.push({ tex: tex.trim(), display: true });
			return '\nMDNMATH' + (mathStash.length - 1) + 'X\n';
		});
		// inline $..$ (no whitespace at either inner edge, no newlines)
		src = src.replace(/\$(?!\s)((?:\\[$]|[^$\n])+?)\$(?!\d)/g, (m, tex) => {
			if (!tex.trim()) return m;
			mathStash.push({ tex: tex.trim(), display: false });
			return 'MDNMATH' + (mathStash.length - 1) + 'X';
		});
		return src;
	}

	function extractWiki(src) {
		// ![[image.png]] -> img with deferred src
		src = src.replace(/!\[\[([^\]|]+?)(?:\|(\d+)?(?:x(\d+))?)?\]\]/g, (m, target, w, h) => {
			let style = '';
			if (w) style += 'max-width:' + w + 'px;';
			if (h) style += 'max-height:' + h + 'px;';
			return '<img class="mdn-wiki-img" data-mdn-src="wiki:' + encodeURIComponent(target.trim()) + '"' +
				(style ? ' style="' + style + '"' : '') + ' alt="' + esc(target.trim()) + '">';
		});
		// [[target|label]] / [[target]] -> clickable span (resolved on click)
		src = src.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (m, target, label) => {
			return '<span class="mdn-wikilink" data-mdn-wiki="' + encodeURIComponent(target.trim()) + '">' +
				esc(label ? label.trim() : target.trim()) + '</span>';
		});
		return src;
	}

	function renderFence(raw) {
		const m = /^ {0,3}(?:```+|~~~+)([^\n]*)\n([\s\S]*?)(?:```+|~~~+)[ \t]*$/.exec(raw);
		if (!m) return '<pre><code>' + esc(raw.replace(/^```+|```+$/g, '')) + '</code></pre>';
		const lang = (m[1] || '').trim().split(/\s+/)[0];
		const code = m[2] || '';
		// mermaid sources are kept verbatim and turned into diagrams by renderMermaid()
		if (lang === 'mermaid') {
			return '<pre class="mdn-mermaid-src" data-mdn-mermaid="' + esc(code) + '"><code class="language-mermaid">'
				+ esc(code) + '</code></pre>';
		}
		return '<pre><code class="' + (lang ? 'language-' + esc(lang) : '') + '">' + esc(code) + '</code></pre>';
	}

	function renderInlineCode(raw) {
		// raw is like `code` — let the original backtick text through escaped
		return '<code>' + esc(raw.replace(/^`+|`+$/g, '')) + '</code>';
	}

	function mathToHtml(tex, display) {
		if (!tex) return '';
		try {
			if (window.katex) {
				return window.katex.renderToString(tex, {
					displayMode: display,
					throwOnError: false,
					strict: false,
					trust: false,
					output: 'html'
				});
			}
		}
		catch (e) {
			/* fall through to raw source */
		}
		// KaTeX missing or failed: show the raw LaTeX so nothing is lost
		return '<code class="mdn-math-raw">' + esc(display ? '$$' + tex + '$$' : '$' + tex + '$') + '</code>';
	}

	function renderFrontmatter(yaml) {
		if (!yaml || !yaml.trim()) return '';
		const rows = [];
		for (const rawLine of yaml.split(/\r?\n/)) {
			const m = /^([A-Za-z_][\w\- ]*)\s*:\s*(.*)$/.exec(rawLine);
			if (!m) continue;
			let val = m[2].trim().replace(/^["']|["']$/g, '');
			if (!val) continue;
			rows.push('<tr><th>' + esc(m[1].trim()) + '</th><td>' + esc(val) + '</td></tr>');
		}
		if (!rows.length) return '';
		return '<details class="mdn-frontmatter" open><summary>Properties</summary>' +
			'<table>' + rows.join('') + '</table></details>';
	}

	/**
	 * Synchronous Markdown -> HTML.
	 * Requires marked to be loaded on the window (vendor/marked.min.js).
	 * KaTeX / highlight.js are optional (used when present).
	 * opts.skipDom: skip all DOM round-trips (used internally as a fallback when
	 * a chrome document rejects innerHTML).
	 */
	function render(source, opts) {
		const skipDom = !!(opts && opts.skipDom);
		const codeStash = [];
		const mathStash = [];
		// strip NUL and stray control chars (breaks innerHTML in Gecko with
		// SyntaxError; also corrupts markup when pasted from PDFs)
		let src = String(source || '')
			.replace(/[\u0000\uFFFE\uFFFF]/g, '')
			.replace(/[\u0001-\u0008\u000B\u000C\u000E-\u001F]/g, ' ')
			.replace(/\r\n?/g, '\n');

		// YAML frontmatter (Obsidian style) -> rendered as a collapsible metadata table
		let frontmatter = '';
		src = src.replace(/^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/, (m, yaml) => {
			frontmatter = renderFrontmatter(yaml);
			return '';
		});

		src = extractCode(src, codeStash);
		src = extractMath(src, mathStash);
		src = extractWiki(src);

		let html;
		try {
			html = window.marked.parse(src, { gfm: true, breaks: true });
		}
		catch (e) {
			logRenderer('marked.parse threw', e);
			html = '<p class="mdn-render-error">render error: ' + esc(e.message) + '</p>';
		}

		// restore fenced / inline code first (block-level <p> wrappers)
		html = html.replace(/<p>\s*MDNBLK(\d+)X\s*<\/p>/g, (m, i) => renderStashedCode(codeStash[+i]));
		html = html.replace(/MDNBLK(\d+)X/g, (m, i) => renderStashedCode(codeStash[+i]));

		// restore math
		html = html.replace(/<p>\s*MDNMATH(\d+)X\s*<\/p>/g, (m, i) => {
			const mi = mathStash[+i];
			return '<div class="mdn-math-d">' + mathToHtml(mi.tex, true) + '</div>';
		});
		html = html.replace(MATH_RE, (m, i) => {
			const mi = mathStash[+i];
			if (!mi) return '';
			return mi.display
				? '<div class="mdn-math-d">' + mathToHtml(mi.tex, true) + '</div>'
				: mathToHtml(mi.tex, false);
		});

		// security: never allow scripts or event handlers from note content
		html = html.replace(/<script[\s\S]*?<\/script>/gi, '')
			.replace(/\son\w+\s*=\s*"[^"]*"/gi, '')
			.replace(/\son\w+\s*=\s*'[^']*'/gi, '');

		// syntax highlight — done inside a detached HTML document so no chrome
		// document ever has to accept innerHTML
		if (window.hljs && !skipDom) {
			try {
				const ldoc = document.implementation.createHTMLDocument('mdn-hl');
				const div = ldoc.createElement('div');
				div.innerHTML = html;
				div.querySelectorAll('pre code').forEach((el) => {
					try {
						if (!el.classList.contains('language-mermaid')) {
							window.hljs.highlightElement(el);
						}
						el.classList.add('hljs');
					}
					catch (e) { /* ignore */ }
				});
				html = div.innerHTML;
			}
			catch (e) {
				logRenderer('highlight round-trip rejected; rendering without highlight', e);
			}
		}

		// standard-markdown images pointing at local files cannot load from a
		// chrome document — defer them to hydrate() like wiki images
		html = html.replace(/<img\s+[^>]*>/gi, (tag) => {
			const m = /\ssrc="([^"]*)"/.exec(tag);
			if (!m) return tag;
			const src2 = m[1];
			if (/^(https?:|data:|chrome:|resource:|moz-extension:)/i.test(src2)) return tag;
			let target = src2;
			try { target = decodeURIComponent(src2); } catch (e) { /* literal '%' in path */ }
			const img = tag.replace(/\ssrc="[^"]*"/, '')
				.replace(/<img/i, '<img data-mdn-src="' + esc(target) + '"');
			return img;
		});

		return frontmatter + html;
	}

	function renderStashedCode(raw) {
		if (raw === undefined) return '';
		return raw.startsWith('```') || raw.startsWith('~~~')
			? renderFence(raw)
			: renderInlineCode(raw);
	}

	/* ---------- filesystem-dependent post-processing ---------- */

	function getPrefName(name) { return 'extensions.zotero.mdnotes.' + name; }

	function dataUrlFromBuffer(buf, filename) {
		let type = 'application/octet-stream';
		const ext = (filename.split('.').pop() || '').toLowerCase();
		const types = {
			png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
			svg: 'image/svg+xml', webp: 'image/webp', bmp: 'image/bmp', ico: 'image/x-icon',
			avif: 'image/avif'
		};
		if (types[ext]) type = types[ext];
		let bin = '';
		const bytes = new Uint8Array(buf);
		const chunk = 0x8000;
		for (let i = 0; i < bytes.length; i += chunk) {
			bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
		}
		return 'data:' + type + ';base64,' + window.btoa(bin);
	}

	const imgCache = new Map(); // absPath -> { mtime, dataUrl }

	async function fileToDataUrl(path) {
		const st = await IOUtils.stat(path);
		const cached = imgCache.get(path);
		if (cached && cached.mtime === st.lastModified) return cached.dataUrl;
		const buf = await IOUtils.read(path);
		const dataUrl = dataUrlFromBuffer(buf, path);
		imgCache.set(path, { mtime: st.lastModified, dataUrl });
		return dataUrl;
	}

	/** depth-limited filename search, closest directory first */
	async function findByName(rootDir, filename, maxDepth) {
		const wanted = filename.toLowerCase();
		async function walk(dir, depth) {
			if (depth > maxDepth) return null;
			let children = [];
			try {
				children = await IOUtils.getChildren(dir);
			}
			catch (e) {
				return null;
			}
			for (const child of children) {
				const base = PathUtils.filename(child).toLowerCase();
				if (base === wanted) return child;
			}
			for (const child of children) {
				try {
					const st = await IOUtils.stat(child);
					if (st.type === 'directory') {
						const hit = await walk(child, depth + 1);
						if (hit) return hit;
					}
				}
				catch (e) { /* ignore */ }
			}
			return null;
		}
		return walk(rootDir, 0);
	}

	async function resolveWiki(noteDir, target) {
		let vaultPref = '';
		try {
			vaultPref = Services.prefs.getStringPref(getPrefName('folder'), '');
		}
		catch (e) { /* prefs may not exist in some contexts */ }
		const candidates = [noteDir];
		if (vaultPref && PathUtils.isAbsolute(vaultPref) && vaultPref !== noteDir) {
			candidates.push(vaultPref);
		}
		else {
			try {
				const dataDir = Zotero.DataDirectory.dir;
				if (dataDir && dataDir !== noteDir) candidates.push(PathUtils.join(dataDir, 'MdNotes'));
			}
			catch (e) { /* ignore */ }
		}
		for (const root of candidates) {
			// exact path relative to root
			const direct = PathUtils.join(root, ...target.split('/'));
			if (await IOUtils.exists(direct)) return direct;
			// try with .md extension
			if (!/\.\w{1,5}$/.test(target)) {
				const withMd = direct + '.md';
				if (await IOUtils.exists(withMd)) return withMd;
			}
			// filename search (depth 3)
			const base = target.split('/').pop();
			const hit = await findByName(root, base, 3);
			if (hit) return hit;
		}
		return null;
	}

	/**
	 * After render() output is inserted into the DOM:
	 * resolve <img data-mdn-src="..."> entries.
	 *  - "wiki:<target>"  -> resolve via resolveWiki
	 *  - relative paths   -> resolve against noteDir
	 * @param {Element} container element containing the rendered html
	 * @param {string} noteDir directory of the .md file
	 */
	async function hydrate(container, noteDir) {
		const imgs = container.querySelectorAll('img[data-mdn-src]');
		for (const img of imgs) {
			const raw = img.getAttribute('data-mdn-src');
			let path = null;
			if (raw.startsWith('wiki:')) {
				path = await resolveWiki(noteDir, decodeURIComponent(raw.slice(5)));
			}
			else if (!/^(https?|data|file|chrome|resource|zotero|moz-extension):/i.test(raw)) {
				// absolute filesystem reference (e.g. an Obsidian vault path) — use as-is
				if (PathUtils.isAbsolute(raw)) {
					try { if (await IOUtils.exists(raw)) path = raw; } catch (e) { /* not found */ }
				}
				else {
					const cand = PathUtils.join(noteDir, ...raw.split('/'));
					if (await IOUtils.exists(cand)) path = cand;
				}
			}
			else {
				img.removeAttribute('data-mdn-src');
				img.src = raw;
				continue;
			}
			img.removeAttribute('data-mdn-src');
			if (path) {
				try {
					img.src = await fileToDataUrl(path);
				}
				catch (e) {
					img.alt = '[missing image: ' + path + ']';
					img.classList.add('mdn-img-missing');
				}
			}
			else {
				img.alt = '[image not found: ' + decodeURIComponent(raw.startsWith('wiki:') ? raw.slice(5) : raw) + ']';
				img.classList.add('mdn-img-missing');
			}
		}
	}

	/* ---------- mermaid diagrams ---------- */

	function logRenderer(msg, err) {
		try {
			if (window.MDNotesCore && window.MDNotesCore._log) {
				window.MDNotesCore._log('[renderer] ' + msg, err);
				return;
			}
		}
		catch (e) { /* fall through to console */ }
		try {
			(Zotero.logError || console.error)('[SideMark renderer] ' + msg
				+ (err ? ' :: ' + (err.message || err) : ''));
		}
		catch (e) { /* ignore */ }
	}

	/**
	 * Replace innerHTML: Gecko rejects HTML strings assigned to elements of
	 * chrome (XUL/XHTML) documents with SyntaxError. DOMParser('text/html')
	 * always uses the HTML parser and never throws — parse, then import the
	 * nodes into the target document. Scripts never run in parser documents.
	 */
	function setHTML(el, html) {
		const owner = el.ownerDocument;
		const parsed = new DOMParser().parseFromString('<body>' + html + '</body>', 'text/html');
		while (el.firstChild) el.removeChild(el.firstChild);
		for (const node of Array.from(parsed.body.childNodes)) {
			el.appendChild(owner.importNode(node, true));
		}
	}

	let mermaidFrame = null;
	let mermaidFramePromise = null; // serializes concurrent ensureMermaidFrame calls

	/* mermaid/d3 measure SVG text with getComputedTextLength and document
	 * lookups — both unreliable inside a chrome (XUL/XHTML) document. The
	 * whole render therefore runs inside a hidden same-origin iframe whose
	 * src is a registered chrome page (mermaidHost.xhtml): a real HTML
	 * document that loads mermaid via its own <script>, so nothing has to
	 * be loadSubScript'ed into a content window (rejected by newer Gecko). */
	async function ensureMermaidFrame() {
		const frameAlive = () => mermaidFrame && document.contains(mermaidFrame)
			&& mermaidFrame.contentWindow && mermaidFrame.contentWindow.mermaid;
		if (frameAlive()) return mermaidFrame;
		// section + reader + self-test may all call this at once: create the
		// frame exactly once and hand the same one to every caller
		if (!mermaidFramePromise) {
			mermaidFramePromise = createMermaidFrame()
				.catch((e) => { mermaidFrame = null; throw e; })
				.finally(() => { mermaidFramePromise = null; });
		}
		return mermaidFramePromise;
	}

	async function createMermaidFrame() {
		if (mermaidFrame && document.contains(mermaidFrame)) {
			mermaidFrame.remove();
		}
		mermaidFrame = document.createElementNS(HTML_NS, 'iframe');
		mermaidFrame.setAttribute('src', 'chrome://mdnotes/content/mermaidHost.xhtml');
		mermaidFrame.style.cssText =
			'position:absolute;left:-99999px;top:0;width:999px;height:999px;border:0;visibility:hidden;';
		(document.body || document.documentElement).appendChild(mermaidFrame);
		await new Promise((resolve) => {
			const doc = mermaidFrame.contentDocument;
			if (doc && doc.location
				&& doc.location.href.indexOf('mermaidHost') !== -1
				&& doc.readyState === 'complete') {
				resolve();
			}
			else {
				mermaidFrame.addEventListener('load', resolve, { once: true });
				setTimeout(resolve, 5000); // never hang rendering on the host page
			}
		});
		const win = mermaidFrame.contentWindow;
		if (!win) throw new Error('mermaid iframe has no contentWindow');
		// mermaidHost.xhtml loads mermaid synchronously before its load event,
		// but poll briefly in case of a slow chrome registration
		for (let i = 0; i < 50 && !(win.mermaid); i++) {
			await new Promise((r) => setTimeout(r, 100));
		}
		if (!win.mermaid) {
			throw new Error('mermaidHost.xhtml did not provide window.mermaid'
				+ ' (href=' + (win.location && win.location.href) + ')');
		}
		try {
			win.mermaid.initialize({
				startOnLoad: false,
				securityLevel: 'loose',
				theme: (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches)
					? 'dark'
					: 'default',
				// pure-SVG labels: foreignObject/HTML labels do not survive
				// being cloned into the chrome document
				flowchart: { htmlLabels: false },
				htmlLabels: false,
				fontFamily: 'Segoe UI, Microsoft YaHei, sans-serif'
			});
		}
		catch (e) { /* defaults are fine */ }
		return mermaidFrame;
	}

	let mermaidSeq = 0;

	/**
	 * Replace <pre class="mdn-mermaid-src"> fallback blocks with rendered SVGs.
	 * On any failure the raw source stays visible, so nothing is lost.
	 */
	async function renderMermaid(container) {
		const blocks = container.querySelectorAll('pre.mdn-mermaid-src[data-mdn-mermaid]');
		logRenderer('renderMermaid: ' + blocks.length + ' block(s)');
		if (!blocks.length) return;
		let frame;
		try {
			frame = await ensureMermaidFrame();
		}
		catch (e) {
			logRenderer('mermaid iframe init failed', e);
			return;
		}
		const mwin = frame.contentWindow;
		for (const pre of blocks) {
			const code = pre.getAttribute('data-mdn-mermaid') || '';
			if (!code.trim()) continue;
			try {
				const id = 'mdnm' + (++mermaidSeq) + Date.now().toString(36);
				// render inside the iframe document; the SVG comes back as a string
				const res = await mwin.mermaid.render(id, code);
				let svg = res && res.svg ? res.svg : null;
				if (!svg) continue;
				// mermaid escapes < and > inside labels twice when it sanitizes
				// them (securityLevel loose + SVG text labels): &amp;lt; shows up
				// literally as "&lt;" — reduce the double escape before injecting
				svg = svg.replace(/&amp;lt;/g, '&lt;').replace(/&amp;gt;/g, '&gt;');
				const wrap = document.createElementNS(HTML_NS, 'div');
				wrap.className = 'mdn-mermaid';
				setHTML(wrap, svg);
				pre.replaceWith(wrap);
			}
			catch (e) {
				logRenderer('mermaid.render failed for block ' + mermaidSeq, e);
				pre.classList.add('mdn-mermaid-failed');
				pre.title = 'mermaid: ' + (e && e.message ? e.message : e);
			}
		}
	}

	/* ---------- Zotero native notes (HTML, i.e. what Better Notes edits) ---------- */

	function renderNoteHTML(html) {
		return String(html || '')
			.replace(/<script[\s\S]*?<\/script>/gi, '')
			.replace(/\son\w+\s*=\s*"[^"]*"/gi, '')
			.replace(/\son\w+\s*=\s*'[^']*'/gi, '');
	}

	window.MDNotesRenderer = {
		render,
		hydrate,
		resolveWiki,
		renderMermaid,
		ensureMermaidFrame,
		setHTML,
		renderNoteHTML,
		fileToDataUrl
	};
})();

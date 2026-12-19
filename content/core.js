/* SideMark for Zotero — core.js
 * Loaded into the main chrome window. Implements all section hooks plus the
 * PDF-reader right-hand note pane:
 *  - note discovery (linked/imported .md attachments)
 *  - creating/linking notes, preview rendering, source editing with manual save
 *  - external-change detection, wiki-link navigation
 *  - section (item pane) and reader pane share the same instance machinery
 */
/* global Zotero, Services, IOUtils, PathUtils, Cc, Ci */
(function () {
	if (typeof window === 'undefined' || window.MDNotesCore) {
		return;
	}

	const PLUGIN_ID = 'md-notes@wuok.dev';
	const HTML_NS = 'http://www.w3.org/1999/xhtml';
	const XUL_NS = 'http://www.mozilla.org/keymaster/gatekeeper/there.is.only.xul';
	const instances = new WeakMap(); // container element -> instance state
	const observedBodies = new Set();
	const readerPanes = new Map(); // reader tabID -> instance state
	const closedPanes = new Set(); // reader tabIDs whose pane the user closed
	const sectionInsts = new Set(); // live section instances (cross-pane sync)
	let tabNotifierID = null;
	let inited = false;

	/* runtime diagnostics -> <DataDirectory>/mdnotes-debug.log (same writer as bootstrap) */
	let logBuf = [];
	function log(msg) {
		try {
			logBuf.push(new Date().toISOString().slice(11, 23) + '  ' + msg);
			if (logBuf.length > 500) logBuf = logBuf.slice(-400);
			const data = logBuf.join('\n') + '\n';
			const file = Components.classes['@mozilla.org/file/local;1']
				.createInstance(Components.interfaces.nsIFile);
			file.initWithPath(Zotero.DataDirectory.dir + '\\mdnotes-debug.log');
			const stream = Components.classes['@mozilla.org/network/file-output-stream;1']
				.createInstance(Components.interfaces.nsIFileOutputStream);
			stream.init(file, 0x02 | 0x08 | 0x20, -1, 0);
			stream.write(data, data.length);
			stream.close();
		}
		catch (e) { /* logging must never throw */ }
	}
	function logError(msg, err) {
		log(msg + ' :: ' + (err && err.name ? err.name + ': ' + err.message + ' | ' + (err.stack || '') : err));
	}

	/* ---------------- localization (plain strings, no fluent dependency) ---------------- */

	const zh = (Zotero.locale || 'en').toLowerCase().startsWith('zh');
	const STR = zh ? {
		newNote: '新建笔记',
		attach: '关联已有笔记',
		refreshList: '刷新列表',
		render: '阅读',
		edit: '编辑',
		saveBtn: '保存',
		saveTitle: '保存修改（Ctrl+S）',
		noChanges: '没有需要保存的修改',
		aiTitle: 'AI：MinerU 转换 PDF / 翻译 / 精读',
		reload: '从磁盘重新加载',
		detach: '移除关联（不删除文件）',
		empty: '尚无关联的 Markdown 笔记',
		emptyHint: '笔记以 .md 文件保存在磁盘上，可用 Obsidian 等编辑器同步编辑。',
		loading: '加载中…',
		saved: '已保存',
		unsaved: '未保存（自动保存已关闭）',
		saving: '保存中…',
		externalChanged: '文件已在磁盘上被修改',
		reloadFile: '重新加载',
		attachTitle: '选择 Markdown 文件',
		failed: '操作失败',
		detached: '已移除关联',
		created: '已创建笔记',
		itemNotSaved: '请先保存该条目',
		noSelection: '未选中条目',
		findFailed: '未找到链接目标',
		split: '分屏预览',
		closePane: '收起笔记面板',
		showPane: '显示笔记面板',
		localize: '本地化图片：把笔记引用的外部图片复制到笔记目录的 images/ 下并改写为相对路径',
		localized: '已本地化 %N 张图片 → images/',
		nothingToLocalize: '没有需要本地化的图片',
		zoteroNote: 'Zotero 笔记',
		chatTitle: 'AI 对话：基于本文全文的多轮问答，可把对话存为 MD 笔记',
		closeShort: '收起'
	} : {
		newNote: 'New note',
		attach: 'Link existing note',
		refreshList: 'Refresh list',
		render: 'Read',
		edit: 'Edit',
		saveBtn: 'Save',
		saveTitle: 'Save changes (Ctrl+S)',
		noChanges: 'No unsaved changes',
		aiTitle: 'AI: MinerU PDF conversion / translate / deep read',
		reload: 'Reload from disk',
		detach: 'Unlink (keep the file)',
		empty: 'No Markdown note linked yet',
		emptyHint: 'Notes are plain .md files on disk, editable in Obsidian or any editor.',
		loading: 'Loading…',
		saved: 'Saved',
		unsaved: 'Unsaved (autosave off)',
		saving: 'Saving…',
		externalChanged: 'File changed on disk',
		reloadFile: 'Reload',
		attachTitle: 'Choose a Markdown file',
		failed: 'Operation failed',
		detached: 'Unlinked',
		created: 'Note created',
		itemNotSaved: 'Save the item first',
		noSelection: 'No item selected',
		findFailed: 'Link target not found',
		split: 'Split preview',
		closePane: 'Hide note pane',
		showPane: 'Show note pane',
		localize: 'Localize images: copy external images into the note\'s images/ folder and rewrite the references as relative paths',
		localized: 'Localized %N image(s) -> images/',
		nothingToLocalize: 'No images to localize',
		zoteroNote: 'Zotero note',
		chatTitle: 'AI chat: multi-turn Q&A on this paper, save the transcript as a MD note',
		closeShort: 'Hide'
	};

	/* ---------------- small utils ---------------- */

	function prefName(name) { return 'extensions.zotero.mdnotes.' + name; }

	function getPrefStr(name, fallback) {
		try { return Services.prefs.getStringPref(prefName(name), fallback || ''); }
		catch (e) { return fallback || ''; }
	}
	function getPrefBool(name, fallback) {
		try { return Services.prefs.getBoolPref(prefName(name), fallback); }
		catch (e) { return fallback; }
	}
	function getPrefInt(name, fallback) {
		try { return Services.prefs.getIntPref(prefName(name), fallback); }
		catch (e) { return fallback; }
	}

	function dirname(p) {
		const i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
		return i > 0 ? p.slice(0, i) : p;
	}

	function getFolder() {
		const pref = getPrefStr('folder', '');
		if (pref && PathUtils.isAbsolute(pref)) return pref;
		return PathUtils.join(Zotero.DataDirectory.dir, 'MdNotes');
	}

	function sanitizeFilename(name) {
		return String(name || '')
			.replace(/[\\/:*?"<>|]/g, '')
			.replace(/\s+/g, ' ')
			.trim()
			.slice(0, 120);
	}

	function renderTemplate(tpl, item) {
		const creators = item.getCreators ? item.getCreators() : [];
		const names = creators.map(c => c.lastName || c.name || '').filter(Boolean);
		const creatorStr = names.slice(0, 3).join(', ') + (names.length > 3 ? ', et al.' : '');
		const first = names[0] || 'item';
		let year = '';
		const ym = /\d{4}/.exec(String(item.getField('date') || ''));
		if (ym) year = ym[0];
		let citekey = '';
		try { citekey = item.getField('citationKey') || ''; } catch (e) { /* field missing */ }
		if (!citekey) citekey = first.replace(/\s+/g, '') + year + item.key.slice(0, 4);
		let selectLink;
		try {
			if (item.libraryID === Zotero.Libraries.userLibraryID) {
				selectLink = 'zotero://select/library/items/' + item.key;
			}
			else {
				const groupID = Zotero.Groups.getGroupIDFromLibraryID(item.libraryID);
				selectLink = 'zotero://select/groups/' + groupID + '/items/' + item.key;
			}
		}
		catch (e) {
			selectLink = 'zotero://select/library/items/' + item.key;
		}
		const map = {
			title: item.getField('title') || 'Untitled',
			creators: creatorStr,
			year,
			citekey,
			itemKey: item.key,
			libraryID: String(item.libraryID),
			date: new Date().toISOString().slice(0, 10),
			doi: item.getField('DOI') || '',
			url: item.getField('url') || '',
			publicationTitle: item.getField('publicationTitle') || '',
			selectLink
		};
		return String(tpl).replace(/\{\{(\w+)\}\}/g, (m, k) => (map[k] !== undefined ? map[k] : m));
	}

	function timeStr(ts) {
		const d = new Date(ts || Date.now());
		return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
	}

	/* ---------------- note <-> item linkage (.md attachments) ---------------- */

	async function getNotes(item) {
		if (!item || !item.isAttachment) return [];
		const out = [];
		const seen = new Set();
		async function pushAttachment(a) {
			if (!a || !a.isAttachment || !a.isAttachment()) return;
			const mode = a.attachmentLinkMode;
			const linked = mode === Zotero.Attachments.LINK_MODE_LINKED_FILE;
			const imported = mode === Zotero.Attachments.LINK_MODE_IMPORTED_FILE;
			if (!linked && !imported) return;
			let path = null;
			try { path = await a.getFilePathAsync(); } catch (e) { /* missing */ }
			if (!path || !/\.md$/i.test(path)) return;
			if (seen.has(path)) return;
			seen.add(path);
			out.push({ attachment: a, path, name: PathUtils.filename(path) });
		}
		async function pushNotesOf(parent) {
			if (!parent || !parent.getNotes) return;
			try {
				for (const id of parent.getNotes()) {
					const n = Zotero.Items.get(id);
					if (!n || !n.isNote || !n.isNote()) continue;
					let title = '';
					try { title = n.getNoteTitle(); } catch (e) { /* untitled */ }
					out.push({
						kind: 'zotero',
						noteItem: n,
						path: 'zotero-note://' + n.libraryID + '/' + n.key,
						name: (title || STR.zoteroNote) + ' (HTML)'
					});
				}
			}
			catch (e) {
				logError('listing note items failed', e);
			}
		}
		if (item.isAttachment()) {
			// selected a .md attachment: show it plus its parent item's notes
			await pushAttachment(item);
			const parent = item.parentItem;
			if (parent && parent.getAttachments) {
				for (const id of parent.getAttachments()) {
					await pushAttachment(Zotero.Items.get(id));
				}
			}
			await pushNotesOf(parent);
		}
		else if (item.isRegularItem()) {
			for (const id of item.getAttachments()) {
				await pushAttachment(Zotero.Items.get(id));
			}
			await pushNotesOf(item);
		}
		return out;
	}

	/* path string -> note descriptor ('zotero-note://lib/key' or a .md file) */
	function resolveNoteRef(path) {
		if (path && path.startsWith('zotero-note://')) {
			const m = /^zotero-note:\/\/(\d+)\/([A-Za-z0-9]+)/.exec(path);
			if (m) {
				const n = Zotero.Items.getByLibraryAndKey(Number(m[1]), m[2]);
				if (n && n.isNote && n.isNote()) {
					let title = '';
					try { title = n.getNoteTitle(); } catch (e) { /* untitled */ }
					return {
						kind: 'zotero',
						noteItem: n,
						path,
						name: (title || STR.zoteroNote) + ' (HTML)'
					};
				}
			}
			return null;
		}
		return { path, name: PathUtils.filename(path) };
	}

	async function uniqueNotePath(folder, base) {
		const stem = base.toLowerCase().endsWith('.md') ? base.slice(0, -3) : base;
		let candidate = PathUtils.join(folder, stem + '.md');
		let i = 2;
		while (await IOUtils.exists(candidate)) {
			candidate = PathUtils.join(folder, stem + '-' + i + '.md');
			i++;
		}
		return candidate;
	}

	/* notes must hang off the regular item; the reader tab's item may be a PDF attachment */
	function targetItemFor(item) {
		if (!item) return null;
		if (item.isRegularItem && item.isRegularItem()) return item;
		if (item.parentItem) return item.parentItem;
		return item;
	}

	async function createNoteForItem(item) {
		const target = targetItemFor(item);
		const folder = getFolder();
		await IOUtils.makeDirectory(folder, { ignoreExisting: true });
		let base = sanitizeFilename(renderTemplate(getPrefStr('filenameTemplate', '{{title}}.md'), target));
		if (!base) base = target.key + '.md';
		const full = await uniqueNotePath(folder, base);
		const stem = PathUtils.filename(full).replace(/\.md$/i, '');
		const content = renderTemplate(getPrefStr('noteTemplate', ''), target);
		await IOUtils.writeUTF8(full, content);
		const attachment = await Zotero.Attachments.linkFromFile({
			file: full,
			parentItemID: target.id,
			title: stem
		});
		return { attachment, path: full };
	}

	async function pickMarkdownFile(win) {
		const fp = Cc['@mozilla.org/filepicker;1'].createInstance(Ci.nsIFilePicker);
		// Zotero 9 (Gecko 140): init() takes a BrowsingContext, not the window
		fp.init(win && win.browsingContext ? win.browsingContext : win,
			STR.attachTitle, Ci.nsIFilePicker.modeOpen);
		fp.appendFilter('Markdown (*.md)', '*.md');
		fp.appendFilters(Ci.nsIFilePicker.filterAll);
		const result = await new Promise((resolve) => fp.open((res) => resolve(res)));
		if (result !== Ci.nsIFilePicker.returnOK) return null;
		return fp.file.path;
	}

	async function attachNote(item, path) {
		const target = targetItemFor(item);
		return Zotero.Attachments.linkFromFile({
			file: path,
			parentItemID: target.id,
			title: PathUtils.filename(path).replace(/\.md$/i, '')
		});
	}

	/* ---------------- DOM skeleton (shared by section and reader pane) ---------------- */

	function h(doc, tag, cls) {
		const el = doc.createElementNS(HTML_NS, tag);
		if (cls) el.className = cls;
		return el;
	}

	function buildSkeleton(container, doc, kind) {
		let root = container.querySelector('.mdn-root');
		if (root) return root;
		root = h(doc, 'div', 'mdn-root');

		const list = h(doc, 'div', 'mdn-list');

		// compact note picker shown instead of the list in the reader pane
		const select = h(doc, 'select', 'mdn-notes-select');
		select.hidden = kind !== 'reader';

		const view = h(doc, 'div', 'mdn-view');
		view.hidden = true;
		const toolbar = h(doc, 'div', 'mdn-toolbar');
		const btnRead = h(doc, 'button', 'mdn-mode-render');
		btnRead.dataset.mdnAct = 'mode-render';
		const btnEdit = h(doc, 'button', 'mdn-mode-edit');
		btnEdit.dataset.mdnAct = 'mode-edit';
		const btnSave = h(doc, 'button', 'mdn-act-save');
		btnSave.dataset.mdnAct = 'save';
		const btnAI = h(doc, 'button', 'mdn-act-ai');
		btnAI.dataset.mdnAct = 'ai-menu';
		btnAI.textContent = 'AI笔记';
		const btnChat = h(doc, 'button', 'mdn-act-chat');
		btnChat.dataset.mdnAct = 'ai-chat';
		btnChat.textContent = 'AI对话';
		const title = h(doc, 'span', 'mdn-title');
		const btnReload = h(doc, 'button', 'mdn-mini mdn-act-reload');
		btnReload.dataset.mdnAct = 'reload';
		btnReload.textContent = '\u21BB';
		const btnLocalize = h(doc, 'button', 'mdn-mini mdn-act-localize');
		btnLocalize.dataset.mdnAct = 'localize';
		btnLocalize.textContent = '\u2913';
		toolbar.append(btnRead, btnEdit, btnSave, btnAI, btnChat, title, btnReload, btnLocalize);
		if (kind === 'reader') {
			// create / link right in the toolbar (the empty state is no longer
			// reachable once notes exist)
			const btnNew = h(doc, 'button', 'mdn-mini mdn-act-new');
			btnNew.dataset.mdnAct = 'new';
			btnNew.textContent = '+';
			const btnAttach = h(doc, 'button', 'mdn-mini mdn-act-attach');
			btnAttach.dataset.mdnAct = 'attach';
			btnAttach.textContent = '\u2693';
			const btnClose = h(doc, 'button', 'mdn-mini mdn-act-close');
			btnClose.dataset.mdnAct = 'close-pane';
			btnClose.textContent = '\u00D7';
			toolbar.append(btnNew, btnAttach, btnClose);
		}
		const status = h(doc, 'div', 'mdn-status');
		status.hidden = true;
		const editorWrap = h(doc, 'div', 'mdn-editor-wrap');
		editorWrap.hidden = true;
		const editor = h(doc, 'textarea', 'mdn-editor');
		editor.spellcheck = false;
		const preview2 = h(doc, 'div', 'mdn-preview2');
		preview2.hidden = true;
		const splitToggle = h(doc, 'button', 'mdn-mini mdn-split-toggle');
		splitToggle.dataset.mdnAct = 'split';
		splitToggle.textContent = '\u25EB';
		editorWrap.append(editor, preview2, splitToggle);
		const preview = h(doc, 'div', 'mdn-preview');

		// AI chat panel (built by content/chat.js on first open); lives inside
		// the view BELOW the toolbar — the toolbar (with the AI对话 toggle)
		// and the note picker stay visible while the chat is open
		const chat = h(doc, 'div', 'mdn-chat');
		chat.hidden = true;

		view.append(toolbar, status, editorWrap, preview, chat);

		const empty = h(doc, 'div', 'mdn-empty');
		empty.hidden = true;
		const emptyText = h(doc, 'div', 'mdn-empty-text');
		const emptyHint = h(doc, 'div', 'mdn-empty-hint');
		const emptyActions = h(doc, 'div', 'mdn-empty-actions');
		const newBtn = h(doc, 'button', 'mdn-new');
		newBtn.dataset.mdnAct = 'new';
		const attachBtn = h(doc, 'button', 'mdn-attach');
		attachBtn.dataset.mdnAct = 'attach';
		emptyActions.append(newBtn, attachBtn);
		empty.append(emptyText, emptyHint, emptyActions);

		root.append(list, select, view, empty);
		container.appendChild(root);
		return root;
	}

	function ensureEls(inst) {
		if (inst.els) return;
		const q = (sel) => inst.body.querySelector(sel);
		inst.els = {
			list: q('.mdn-list'),
			select: q('.mdn-notes-select'),
			view: q('.mdn-view'),
			empty: q('.mdn-empty'),
			title: q('.mdn-title'),
			preview: q('.mdn-preview'),
			editorWrap: q('.mdn-editor-wrap'),
			editor: q('.mdn-editor'),
			preview2: q('.mdn-preview2'),
			status: q('.mdn-status'),
			btnRead: q('.mdn-mode-render'),
			btnEdit: q('.mdn-mode-edit'),
			btnReload: q('.mdn-act-reload'),
			btnSave: q('.mdn-act-save'),
			btnAI: q('.mdn-act-ai'),
			btnChat: q('.mdn-act-chat'),
			chat: q('.mdn-chat'),
			btnNew: q('.mdn-act-new'),
			btnAttach: q('.mdn-act-attach'),
			btnClose: q('.mdn-act-close'),
			btnLocalize: q('.mdn-act-localize')
		};
		applyI18n(inst);
		applyFontPrefs(inst);
	}

	function applyI18n(inst) {
		const e = inst.els;
		e.btnRead.textContent = STR.render;
		e.btnEdit.textContent = STR.edit;
		e.btnReload.title = STR.reload;
		e.btnSave.textContent = STR.saveBtn;
		e.btnSave.title = STR.saveTitle;
		if (e.btnAI) e.btnAI.title = STR.aiTitle;
		if (e.btnChat) e.btnChat.title = STR.chatTitle;
		if (e.btnNew) e.btnNew.title = STR.newNote;
		if (e.btnAttach) e.btnAttach.title = STR.attach;
		if (e.btnLocalize) e.btnLocalize.title = STR.localize;
		e.empty.querySelector('.mdn-empty-text').textContent = STR.empty;
		e.empty.querySelector('.mdn-empty-hint').textContent = STR.emptyHint;
		const newBtn = e.empty.querySelector('.mdn-new');
		const attachBtn = e.empty.querySelector('.mdn-attach');
		newBtn.textContent = STR.newNote;
		attachBtn.textContent = STR.attach;
		e.editorWrap.querySelector('.mdn-split-toggle').title = STR.split;
	}

	function applyFontPrefs(inst) {
		const size = getPrefInt('fontSize', 12);
		inst.els.editor.style.fontSize = size + 'px';
		inst.els.preview.style.fontSize = (size + 1) + 'px';
		inst.els.preview2.style.fontSize = (size + 1) + 'px';
	}

	/* ---------------- instance lifecycle ---------------- */

	function getInstance(body) {
		return instances.get(body);
	}

	function createInstance(opts) {
		const inst = {
			kind: opts.kind || 'section',
			tabID: opts.tabID || null,
			body: opts.container,
			doc: opts.doc,
			win: opts.win,
			item: null,
			notes: [],
			current: null,
			currentByItem: new Map(),
			content: '',
			dirty: false,
			lastSavedAt: 0,
			externalChanged: false,
			mtime: 0,
			mode: 'preview',
			els: null,
			needLoad: false,
			saveTimer: null,
			previewTimer: null,
			refresh: opts.refresh || null,
			disposed: false
		};
		instances.set(opts.container, inst);
		observedBodies.add(opts.container);
		if (inst.kind === 'section') sectionInsts.add(inst);

		buildSkeleton(opts.container, opts.doc, inst.kind);
		ensureEls(inst);

		opts.container.addEventListener('click', (e) => onBodyClick(inst, e));
		if (inst.els.select) {
			inst.els.select.addEventListener('change', () => {
				const path = inst.els.select.value;
				if (path && path !== inst.current) {
					const ref = resolveNoteRef(path);
					if (ref) {
						openNote(inst, ref).catch((e) => logError('select open failed', e));
					}
				}
			});
		}
		inst.els.editor.addEventListener('input', () => onEditorInput(inst));
		inst.els.editor.addEventListener('keydown', (e) => onEditorKeydown(inst, e));
		inst.els.preview.addEventListener('click', (e) => handleContentClick(inst, inst.els.preview, e));
		inst.els.preview2.addEventListener('click', (e) => handleContentClick(inst, inst.els.preview2, e));

		// NB: 'attachment' is NOT a legal Notifier type (attachments are items);
		// registering it throws "Invalid type 'attachment'" on Zotero 7/9
		inst.notifierID = Zotero.Notifier.registerObserver({
			notify: (event, type, ids) => {
				if (!inst.item || inst.disposed) return;
				if (!['add', 'delete', 'modify'].includes(event)) return;
				if (type !== 'item') return;
				const related = ids.some((id) => {
					if (id === inst.item.id) return true;
					const it = Zotero.Items.get(id);
					return it && it.parentItemID === inst.item.id;
				});
				if (!related) return;
				if (inst.refresh) inst.refresh();
				// a Zotero note edited elsewhere (e.g. Better Notes) reloads live
				if (inst.currentKind === 'zotero' && !inst.dirty && inst.current) {
					const ref = resolveNoteRef(inst.current);
					if (ref) openNote(inst, ref).catch(() => { });
				}
			}
		}, ['item'], 'mdnotes', 50);

		return inst;
	}

	function destroyInstance(inst) {
		if (!inst) return;
		inst.disposed = true;
		clearTimeout(inst.saveTimer);
		clearTimeout(inst.previewTimer);
		// abort any in-flight chat request owned by this instance
		if (inst.chatByItem) {
			for (const st of inst.chatByItem.values()) {
				if (st.controller) {
					try { st.controller.abort(); }
					catch (e) { /* ignore */ }
				}
			}
		}
		if (inst.notifierID) Zotero.Notifier.unregisterObserver(inst.notifierID);
		observedBodies.delete(inst.body);
		instances.delete(inst.body);
		sectionInsts.delete(inst);
	}

	/* ---------------- UI state ---------------- */

	function showPane(inst, pane) {
		// pane: 'view' | 'empty' | 'chat'
		const e = inst.els;
		if (pane === 'chat' || inst.chatMode) {
			// chat swaps only the content area BELOW the toolbar: the note
			// picker and the toolbar (with the AI对话 toggle) stay visible.
			// A refreshNotes()/openNote() completing while the chat is open
			// (boot race, transcript save, notifier event) lands here with
			// pane 'view'/'empty' and must keep the chat visible.
			e.view.hidden = false;
			e.empty.hidden = true;
			if (e.select) e.select.hidden = inst.kind !== 'reader';
			e.preview.hidden = true;
			e.editorWrap.hidden = true;
			e.chat.hidden = false;
			setToolbarForChat(inst, true);
			return;
		}
		e.chat.hidden = true;
		e.view.hidden = pane !== 'view';
		e.empty.hidden = pane !== 'empty';
		if (e.select) e.select.hidden = !(pane === 'view' && inst.kind === 'reader');
		setToolbarForChat(inst, false);
	}

	/* chat mode trims the toolbar: 新建 / 关联 / 图片本地化 / 重载 act on the
	 * note file and make no sense while chatting, so they hide; 收起 becomes
	 * a framed text button to match the row's button style */
	function setToolbarForChat(inst, chat) {
		const e = inst.els;
		if (e.btnLocalize) e.btnLocalize.hidden = chat;
		if (e.btnNew) e.btnNew.hidden = chat;
		if (e.btnAttach) e.btnAttach.hidden = chat;
		if (e.btnReload) e.btnReload.hidden = chat;
		if (e.btnClose) {
			e.btnClose.classList.toggle('mdn-mini', !chat);
			e.btnClose.classList.toggle('mdn-tbtext', chat);
			e.btnClose.textContent = chat ? STR.closeShort : '\u00D7';
		}
	}

	/* AI chat mode is owned by content/chat.js; core only swaps the panes.
	 * Closing goes through updateList() + setMode() so the toolbar layout and
	 * the note content area (preview/editor) are restored by the same logic
	 * that lays them out everywhere else. */
	function setChatMode(inst, on) {
		inst.chatMode = !!on;
		if (inst.els.btnChat) inst.els.btnChat.classList.toggle('active', inst.chatMode);
		if (inst.chatMode) showPane(inst, 'chat');
		else {
			updateList(inst);
			setMode(inst, inst.mode || 'preview', { silent: true });
		}
	}

	function showEmpty(inst) {
		showPane(inst, 'empty');
	}

	function setMode(inst, mode, opts) {
		// explicit 阅读/编辑 (or any openNote that lands here) exits the chat
		// overlay first, so note content and chat never show at the same time
		if (inst.chatMode) {
			inst.chatMode = false;
			if (inst.els.btnChat) inst.els.btnChat.classList.remove('active');
			inst.chatUi = null;
			inst.els.chat.textContent = '';
			inst.els.chat.hidden = true;
		}
		inst.mode = mode;
		const e = inst.els;
		e.btnRead.classList.toggle('active', mode === 'preview');
		e.btnEdit.classList.toggle('active', mode === 'edit');
		if (mode === 'edit') {
			e.editorWrap.hidden = false;
			e.preview.hidden = true;
			e.editor.value = inst.content;
			const split = getPrefBool('splitPreview', true) && !inst.noSplit;
			e.preview2.hidden = !split;
			e.editorWrap.classList.toggle('split', split);
			const st = e.editorWrap.querySelector('.mdn-split-toggle');
			st.hidden = false;
			st.classList.toggle('active', split);
			renderPreview2(inst);
		}
		else {
			e.editorWrap.hidden = true;
			e.preview.hidden = false;
			// the editor may have changed the content since this preview was
			// last rendered (edits before clicking 阅读): re-render so the
			// preview always reflects the note as it is right now. openNote
			// passes silent + renders explicitly right after.
			if (!opts || !opts.silent) {
				renderPreviewMain(inst)
					.catch((e) => logError('preview refresh on mode switch failed', e));
			}
		}
		if (!opts || !opts.silent) updateStatus(inst);
	}

	async function hydrateZoteroNoteImages(el, noteItem) {
		if (!noteItem || !el.querySelector) return;
		const imgs = el.querySelectorAll('img[data-attachment-key]');
		for (const img of imgs) {
			const key = img.getAttribute('data-attachment-key');
			if (!key) continue;
			try {
				const att = Zotero.Items.getByLibraryAndKey(noteItem.libraryID, key);
				const p = att && att.isAttachment && att.isAttachment()
					? await att.getFilePathAsync()
					: null;
				if (p) img.src = await window.MDNotesRenderer.fileToDataUrl(p);
			}
			catch (e) {
				logError('note image load failed (key ' + key + ')', e);
			}
		}
	}

	async function renderPreviewInto(el, inst) {
		const isZotero = inst.currentKind === 'zotero';
		let html;
		try {
			html = isZotero
				? window.MDNotesRenderer.renderNoteHTML(inst.content)
				: window.MDNotesRenderer.render(inst.content);
		}
		catch (e) {
			logError('render() threw; retrying without DOM round-trips', e);
			try {
				html = isZotero
					? window.MDNotesRenderer.renderNoteHTML(inst.content)
					: window.MDNotesRenderer.render(inst.content, { skipDom: true });
			}
			catch (e2) {
				logError('skipDom retry also failed', e2);
				html = '<p class="mdn-render-error">render error: '
					+ (e && e.message ? e.message : e) + '</p>';
			}
		}
		try {
			window.MDNotesRenderer.setHTML(el, html);
		}
		catch (e) {
			// last resort: plain text so the note is still visible
			logError('setHTML failed; showing plain text', e);
			el.textContent = inst.content || '';
		}
		bindContent(inst, el);
		if (isZotero) {
			try {
				await hydrateZoteroNoteImages(el, inst.currentNoteItem);
			}
			catch (e) {
				logError('note image hydration failed', e);
			}
			return;
		}
		try {
			await window.MDNotesRenderer.hydrate(el, dirname(inst.current || ''));
		}
		catch (e) {
			logError('hydrate() failed', e);
		}
		try {
			await window.MDNotesRenderer.renderMermaid(el);
		}
		catch (e) {
			logError('renderMermaid() failed', e);
		}
	}

	async function renderPreview2(inst) {
		if (inst.els.preview2.hidden) return;
		await renderPreviewInto(inst.els.preview2, inst);
		inst.els.preview2.scrollTop = 0;
	}

	async function renderPreviewMain(inst) {
		await renderPreviewInto(inst.els.preview, inst);
		inst.els.preview.scrollTop = 0;
	}

	function bindContent(inst, el) {
		el.querySelectorAll('a[href]').forEach((a) => {
			a.setAttribute('data-mdn-ext', a.getAttribute('href'));
			a.removeAttribute('href');
			a.classList.add('mdn-link');
		});
	}

	async function handleContentClick(inst, el, event) {
		const t = event.target;
		if (t.matches && t.matches('input[type="checkbox"]')) {
			event.preventDefault(); // rendered view is read-only
			return;
		}
		const wiki = t.closest ? t.closest('.mdn-wikilink') : null;
		if (wiki) {
			event.preventDefault();
			const target = decodeURIComponent(wiki.getAttribute('data-mdn-wiki') || '');
			const path = await window.MDNotesRenderer.resolveWiki(dirname(inst.current), target);
			if (path && /\.md$/i.test(path)) {
				await openNote(inst, { path, name: PathUtils.filename(path) });
			}
			else if (path) {
				Zotero.File.launchFile(path);
			}
			else {
				updateStatus(inst, STR.findFailed + ': ' + target);
			}
			return;
		}
		const link = t.closest ? t.closest('.mdn-link') : null;
		if (link) {
			const url = link.getAttribute('data-mdn-ext') || '';
			if (url.startsWith('zotero://')) {
				inst.win.ZoteroPane && inst.win.ZoteroPane.loadURI(url, event);
			}
			else if (!/^[a-z][a-z0-9+.-]*:/i.test(url) && /\.md$/i.test(url.split('#')[0])) {
				// relative link to a sibling note (e.g. [full.md](full.md))
				const base = dirname(inst.current || '');
				let path = null;
				try {
					const cand = PathUtils.join(base, ...url.split('/'));
					if (await IOUtils.exists(cand)) path = cand;
				}
				catch (e) { /* ignore */ }
				if (!path) {
					path = await window.MDNotesRenderer.resolveWiki(base, url.replace(/\.md$/i, ''));
				}
				if (path) {
					await openNote(inst, { path, name: PathUtils.filename(path) });
				}
				else {
					updateStatus(inst, STR.findFailed + ': ' + url);
				}
			}
			else {
				Zotero.launchURL(url);
			}
		}
	}

	/* ---------------- open / save / reload ---------------- */

	async function openNote(inst, note, opts) {
		if (!note) return;
		const isZotero = note.kind === 'zotero' && note.noteItem;
		if (!isZotero && !note.path) return;
		inst.currentKind = isZotero ? 'zotero' : 'md';
		inst.currentNoteItem = isZotero ? note.noteItem : null;
		inst.current = note.path;
		if (inst.item) inst.currentByItem.set(inst.item.id, note.path);
		let content = '';
		if (isZotero) {
			try { content = inst.currentNoteItem.getNote(); }
			catch (e) {
				try { content = inst.currentNoteItem.note || ''; } catch (e2) { content = ''; }
			}
		}
		else {
			try {
				content = await IOUtils.readUTF8(note.path);
			}
			catch (e) {
				content = '';
				updateStatus(inst, '[SideMark] read error: ' + e.message);
			}
		}
		inst.content = content;
		inst.dirty = false;
		inst.lastSavedAt = 0;
		inst.externalChanged = false;
		// a pending preview/autosave timer from the previous note must never
		// fire against the newly opened one
		clearTimeout(inst.saveTimer);
		clearTimeout(inst.previewTimer);
		if (!isZotero) {
			try {
				inst.mtime = (await IOUtils.stat(note.path)).lastModified;
			}
			catch (e) { inst.mtime = 0; }
		}
		showPane(inst, 'view');
		inst.els.title.textContent = note.name || PathUtils.filename(note.path);
		inst.els.title.title = note.path;
		if (inst.mode === 'edit') {
			inst.els.editor.value = content;
			renderPreview2(inst);
		}
		else {
			setMode(inst, 'preview', { silent: true });
		}
		await renderPreviewMain(inst);
		updateList(inst);
		updateStatus(inst);
		if (opts && opts.scroll) inst.els.view.scrollTop = 0;
		syncOtherViews(inst);
	}

	/* keep the reader pane and the item-pane section showing the same note */
	function syncOtherViews(inst) {
		if (!inst.item) return;
		const itemID = inst.item.id;
		for (const other of getAllInstances()) {
			if (other === inst || other.disposed || !other.item) continue;
			if (other.item.id !== itemID) continue;
			if (other.current === inst.current || other.dirty) continue;
			other.needLoad = false;
			const ref = resolveNoteRef(inst.current);
			if (ref) {
				openNote(other, ref).catch((e) => logError('sync openNote failed', e));
			}
		}
	}

	function getAllInstances() {
		const out = [];
		for (const body of observedBodies) {
			const inst = instances.get(body);
			if (inst) out.push(inst);
		}
		return out;
	}

	// Refresh only views of the saved note. Reopening a note here would also
	// switch other views, reset their editors and leave their chat mode.
	function notifyOtherViews(source, path, content, mtime) {
		for (const peer of getAllInstances()) {
			if (peer === source || peer.disposed || peer.current !== path) continue;
			try {
				if (peer.dirty) {
					if (peer.content !== content) peer.externalChanged = true;
					updateStatus(peer);
					continue;
				}
				peer.mtime = mtime;
				if (peer.content === content) continue;
				peer.content = content;
				peer.lastSavedAt = Date.now();
				if (peer.mode === 'edit') peer.els.editor.value = content;
				updateStatus(peer);
				if (!peer.chatMode) {
					const preview = peer.mode === 'edit' ? renderPreview2(peer) : renderPreviewMain(peer);
					preview.catch(e => logError('refresh peer preview failed', e));
				}
			}
			catch (e) {
				logError('refresh peer failed', e);
			}
		}
	}

	async function saveNote(inst) {
		const { current: path, content, currentNoteItem: note } = inst;
		if (!path) return;
		const isZotero = inst.currentKind === 'zotero' && note;
		updateStatus(inst, STR.saving);
		try {
			if (isZotero) {
				note.setNote(content);
				await note.saveTx();
			}
			else {
				await IOUtils.writeUTF8(path, content);
			}
		}
		catch (e) {
			logError('note save failed', e);
			if (!inst.disposed && inst.current === path) {
				inst.dirty = true;
				updateStatus(inst, '[SideMark] ' + (isZotero ? STR.failed : 'save error') + ': ' + e.message);
			}
			return;
		}
		let mtime = 0;
		if (!isZotero) {
			try { mtime = (await IOUtils.stat(path)).lastModified; }
			catch (e) { logError('stat after saving failed', e); }
		}
		if (!inst.disposed && inst.current === path) {
			inst.mtime = mtime;
			inst.dirty = inst.content !== content;
			inst.lastSavedAt = Date.now();
			updateStatus(inst);
		}
		notifyOtherViews(inst, path, content, mtime);
	}

	async function checkExternal(inst) {
		if (!inst.current || inst.currentKind === 'zotero') return;
		let mtime = 0;
		try { mtime = (await IOUtils.stat(inst.current)).lastModified; }
		catch (e) { return; }
		if (mtime > inst.mtime) {
			if (!inst.dirty) {
				await openNote(inst, { path: inst.current });
			}
			else {
				inst.externalChanged = true;
				updateStatus(inst);
			}
		}
	}

	function updateStatus(inst, override) {
		const e = inst.els;
		if (e.btnSave) e.btnSave.classList.toggle('dirty', !!inst.dirty);
		if (!inst.current) { e.status.hidden = true; return; }
		e.status.hidden = false;
		e.status.classList.remove('mdn-warn');
		if (override) {
			e.status.textContent = override;
			return;
		}
		if (inst.externalChanged && inst.dirty) {
			e.status.classList.add('mdn-warn');
			e.status.textContent = '';
			const span = inst.doc.createElementNS(HTML_NS, 'span');
			span.textContent = STR.externalChanged + ' — ';
			const btn = inst.doc.createElementNS(HTML_NS, 'button');
			btn.className = 'mdn-mini mdn-status-reload';
			btn.textContent = STR.reloadFile;
			btn.dataset.mdnAct = 'status-reload';
			e.status.append(span, btn);
			return;
		}
		inst.externalChanged = false;
		if (inst.dirty) {
			e.status.textContent = STR.unsaved;
		}
		else if (inst.lastSavedAt) {
			// claim "saved" only after an actual save in this session
			e.status.textContent = STR.saved + ' · ' + timeStr(inst.lastSavedAt);
		}
		else {
			// freshly opened, never saved from here: nothing to report
			e.status.hidden = true;
		}
	}

	function updateList(inst) {
		const e = inst.els;
		e.list.textContent = '';
		for (const note of inst.notes) {
			const row = h(inst.doc, 'div', 'mdn-note-row' + (note.path === inst.current ? ' active' : ''));
			row.dataset.mdnAct = 'open';
			row.dataset.path = note.path;
			const name = h(inst.doc, 'span', 'mdn-note-name');
			name.textContent = note.name;
			name.title = note.path;
			row.append(name);
			if (note.kind !== 'zotero') {
				const btns = h(inst.doc, 'span', 'mdn-row-btns');
				const detach = h(inst.doc, 'button', 'mdn-mini mdn-danger');
				detach.dataset.mdnAct = 'detach';
				detach.dataset.path = note.path;
				detach.textContent = '\u00D7';
				detach.title = STR.detach;
				btns.append(detach);
				row.append(btns);
			}
			e.list.append(row);
		}
		// reader pane: compact dropdown instead of the row list
		if (e.select) {
			const sel = e.select;
			sel.textContent = '';
			const counts = new Map();
			if (!inst.notes.length) {
				const opt = inst.doc.createElementNS(HTML_NS, 'option');
				opt.textContent = STR.empty;
				sel.append(opt);
			}
			for (const note of inst.notes) {
				const n = (counts.get(note.name) || 0) + 1;
				counts.set(note.name, n);
				const opt = inst.doc.createElementNS(HTML_NS, 'option');
				opt.value = note.path;
				opt.textContent = n > 1 ? note.name + ' #' + n : note.name;
				opt.title = note.path;
				if (note.path === inst.current) opt.selected = true;
				sel.append(opt);
			}
		}
		showPane(inst, (inst.notes.length || inst.current) ? 'view' : 'empty');
	}

	/* ---------------- note image localization ---------------- */

	function djb2Hash(str) {
		let hv = 5381;
		for (let i = 0; i < str.length; i++) hv = (((hv << 5) + hv) + str.charCodeAt(i)) >>> 0;
		return hv.toString(36);
	}

	function isLocalImageRef(ref) {
		return ref && !/^(https?:|data:|file:|chrome:|resource:|zotero:|moz-extension:)/i.test(ref);
	}

	async function findImageFile(ref, noteDir) {
		const r = ref.trim();
		if (!r) return null;
		let dec = r;
		try { dec = decodeURIComponent(r); } catch (e) { /* literal '%' in path */ }
		// absolute windows/unix path — the Obsidian vault case
		for (const cand of [r, dec]) {
			if (!cand) continue;
			if (/^[A-Za-z]:[\\/]/.test(cand) || cand.startsWith('\\\\') || cand.startsWith('/')) {
				try { if (await IOUtils.exists(cand)) return cand; } catch (e) { /* not found */ }
			}
		}
		try {
			return await window.MDNotesRenderer.resolveWiki(noteDir, dec);
		}
		catch (e) {
			return null;
		}
	}

	/* Copies every external image referenced by the current note into the note
	 * folder's images/ subdir and rewrites the references to relative paths.
	 * The note (an attachment inside Zotero storage) then travels with its
	 * images: no dependency on the Obsidian vault location. */
	async function localizeNoteImages(inst) {
		if (!inst.current) return;
		const notePath = inst.current;
		const noteDir = dirname(notePath);
		let content = '';
		try {
			content = await IOUtils.readUTF8(notePath);
		}
		catch (e) {
			updateStatus(inst, STR.failed + ': ' + e.message);
			return;
		}
		const notePrefix = noteDir.replace(/\\/g, '/') + '/';
		const copied = new Map(); // resolved abs path -> relative images/ ref
		const refs = new Set();
		for (const m of content.matchAll(/!\[[^\]]*\]\(\s*([^)\n]+?)\s*\)/g)) {
			refs.add(m[1]);
		}
		for (const m of content.matchAll(/!\[\[([^\]|]+?)(?:\|[^\]]*)?\]\]/g)) {
			try { refs.add(decodeURIComponent(m[1].trim())); }
			catch (e) { refs.add(m[1].trim()); }
		}

		async function resolveRef(ref) {
			if (!isLocalImageRef(ref) || ref.startsWith('images/')) return;
			const found = await findImageFile(ref, noteDir);
			if (!found) return;
			if (found.replace(/\\/g, '/').toLowerCase().startsWith(notePrefix.toLowerCase())) return;
			if (copied.has(found)) return;
			const imgDir = PathUtils.join(noteDir, 'images');
			await IOUtils.makeDirectory(imgDir, { ignoreExisting: true });
			let name = PathUtils.filename(found);
			let dest = PathUtils.join(imgDir, name);
			try {
				if (await IOUtils.exists(dest)) dest = PathUtils.join(imgDir, djb2Hash(found) + '-' + name);
				await IOUtils.copy(found, dest);
			}
			catch (e) {
				logError('copy image failed: ' + found, e);
				return;
			}
			copied.set(found, 'images/' + encodeURI(PathUtils.filename(dest)));
		}

		for (const ref of refs) await resolveRef(ref);
		if (!copied.size) {
			updateStatus(inst, STR.nothingToLocalize);
			return;
		}

		let count = copied.size;
		content = content.replace(/(!\[[^\]]*\]\(\s*)([^)\n]+?)(\s*\))/g, (m, a, ref, b) => {
			const rel = copied.get(ref.trim());
			return rel ? a + rel + b : m;
		});
		content = content.replace(/!\[\[([^\]|]+?)(?:\|([^\]]*))?\]\]/g, (m, target, label) => {
			let key = target.trim();
			try { key = decodeURIComponent(key); } catch (e) { /* literal % */ }
			const rel = copied.get(key);
			if (!rel) return m;
			return '![' + (label || '') + '](' + rel + ')';
		});

		try {
			await IOUtils.writeUTF8(notePath, content);
			inst.mtime = (await IOUtils.stat(notePath)).lastModified;
		}
		catch (e) {
			updateStatus(inst, STR.failed + ': ' + e.message);
			return;
		}
		log('localized ' + count + ' image(s) for ' + notePath);
		inst.content = content;
		inst.dirty = false;
		await openNote(inst, { path: notePath });
		updateStatus(inst, STR.localized.replace('%N', count));
	}

	/* ---------------- shared refresh ---------------- */

	async function refreshNotes(inst) {
		if (!inst.item || inst.disposed) return;
		inst.notes = await getNotes(inst.item);
		log('refreshNotes kind=' + inst.kind + ' item=' + inst.item.id + ' notes=' + inst.notes.length
			+ (inst.notes.length ? ' [' + inst.notes.map((n) => n.name).join(', ') + ']' : ''));
		updateList(inst);
		const currentLinked = inst.current && inst.notes.some((n) => n.path === inst.current);
		if (inst.current && !currentLinked) {
			// current was detached; fall back below
			inst.current = null;
			inst.dirty = false;
		}
		if (!inst.current && inst.notes.length) {
			await openNote(inst, inst.notes[0]);
		}
			else if (inst.current && inst.needLoad) {
				inst.needLoad = false;
				const ref = resolveNoteRef(inst.current);
				if (ref) await openNote(inst, ref);
			}
		else if (inst.current) {
			await checkExternal(inst);
		}
		else {
			showEmpty(inst);
		}
	}

	/* ---------------- section event delegation ---------------- */

	async function onBodyClick(inst, event) {
		const btn = event.target.closest ? event.target.closest('[data-mdn-act]') : null;
		if (!btn) return;
		const act = btn.dataset.mdnAct;
		log('click act=' + act + ' kind=' + inst.kind + ' item=' + (inst.item ? inst.item.id : 'null'));
		try {
			if (act === 'open') {
				if (event.target.closest('button')) return; // inner buttons handled below
				const path = btn.dataset.path;
				if (path !== inst.current) {
					const ref = resolveNoteRef(path);
					if (ref) {
						await openNote(inst, ref);
						setMode(inst, inst.mode);
					}
				}
			}
			else if (act === 'save') {
				if (inst.dirty) await saveNote(inst);
				else updateStatus(inst, STR.noChanges);
			}
			else if (act === 'detach') {
				event.stopPropagation();
				await detachPath(inst, btn.dataset.path);
			}
			else if (act === 'new') {
				await createAndOpen(inst);
			}
			else if (act === 'attach') {
				const path = await pickMarkdownFile(inst.win);
				if (path && inst.item) {
					await attachNote(inst.item, path);
					log('attached ' + path);
					await inst.refresh();
				}
				else if (!path) {
					log('attach: picker cancelled');
				}
				else {
					log('attach: no item bound to this ' + inst.kind + ' instance');
					updateStatus(inst, STR.noSelection);
				}
			}
			else if (act === 'mode-render') {
				setMode(inst, 'preview');
			}
			else if (act === 'mode-edit') {
				setMode(inst, 'edit');
			}
			else if (act === 'reload') {
				await reloadCurrent(inst, true);
			}
			else if (act === 'split') {
				const cur = getPrefBool('splitPreview', true);
				Services.prefs.setBoolPref(prefName('splitPreview'), !cur);
				// switching split always lands in edit mode so there is visible feedback
				setMode(inst, 'edit');
			}
			else if (act === 'status-reload') {
				inst.dirty = false;
				inst.externalChanged = false;
				await reloadCurrent(inst, true);
			}
			else if (act === 'localize') {
				await localizeNoteImages(inst);
			}
			else if (act === 'close-pane') {
				closeReaderPane(inst.tabID, true);
			}
			else if (act === 'ai-menu') {
				if (window.MDNotesAI) window.MDNotesAI.toggleMenu(inst, btn);
				else updateStatus(inst, '[AI] 模块未加载');
			}
			else if (act === 'ai-chat') {
				if (window.MDNotesChat) window.MDNotesChat.toggle(inst);
				else updateStatus(inst, '[AI] 对话模块未加载');
			}
		}
		catch (e) {
			logError('action "' + act + '" failed', e);
			updateStatus(inst, '[SideMark] ' + STR.failed + ': ' + e.message);
		}
	}

	async function reloadCurrent(inst, force) {
		if (!inst.current) return;
		if (inst.dirty && !force) {
			inst.externalChanged = true;
			updateStatus(inst);
			return;
		}
		const ref = resolveNoteRef(inst.current);
		if (ref) await openNote(inst, ref);
		if (inst.mode === 'edit') setMode(inst, 'edit');
	}

	async function detachPath(inst, path) {
		const note = inst.notes.find((n) => n.path === path);
		if (note && note.attachment) {
			await note.attachment.eraseTx();
			if (inst.current === path) {
				inst.current = null;
				inst.content = '';
				inst.dirty = false;
			}
			await inst.refresh();
			updateStatus(inst, STR.detached);
		}
	}

	async function createAndOpen(inst) {
		if (!inst.item) {
			log('createAndOpen: no item bound to this ' + inst.kind + ' instance');
			updateStatus(inst, STR.noSelection);
			return;
		}
		const res = await createNoteForItem(inst.item);
		log('created note ' + res.path);
		await inst.refresh();
		await openNote(inst, { path: res.path, name: PathUtils.filename(res.path) });
		setMode(inst, 'edit');
		updateStatus(inst, STR.created);
	}

	/* ---------------- editor events ---------------- */

	function onEditorInput(inst) {
		inst.content = inst.els.editor.value;
		inst.dirty = true;
		updateStatus(inst);
		clearTimeout(inst.previewTimer);
		inst.previewTimer = setTimeout(() => {
			if (inst.mode === 'edit') renderPreview2(inst);
		}, 250);
	}

	function onEditorKeydown(inst, event) {
		if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
			event.preventDefault();
			saveNote(inst);
		}
	}

	/* ---------------- reader (PDF) right-hand note pane ---------------- */

	async function ensureReaderPane(tabID) {
		if (!getPrefBool('readerPane', true)) return;
		try {
			if (readerPanes.has(tabID)) {
				closedPanes.delete(tabID);
				updateReopenBtn();
				return;
			}
			const container = window.document.getElementById(tabID);
			if (!container) {
				log('ensureReaderPane: no container #' + tabID);
				return;
			}
			if (container.querySelector('.mdn-reader-pane')) return;

			// wait for the reader browser to appear (background tabs are created
			// lazily on first select; the 'select' notification re-calls us anyway)
			let browser = null;
			for (let i = 0; i < 10; i++) {
				browser = container.querySelector('browser.reader');
				if (browser) break;
				await new Promise((r) => window.setTimeout(r, 200));
			}
			if (!browser) {
				log('ensureReaderPane: no browser.reader in #' + tabID + ' after 6s');
				return;
			}
			if (readerPanes.has(tabID)) return;

			// resolve the item behind the tab (several fallbacks: reader instance,
			// tab data, attachment -> parent)
			let itemID = null;
			let attachmentID = null;
			try {
				const reader = Zotero.Reader.getByTabID(tabID);
				if (reader) {
					itemID = reader._itemID
						|| (reader._item && reader._item.id)
						|| (reader.itemID || null);
					attachmentID = reader._attachmentID || null;
				}
			}
			catch (e) { logError('reader lookup failed', e); }
			if (!itemID) {
				try {
					const tab = (window.Zotero_Tabs && window.Zotero_Tabs._tabs || [])
						.find((t) => t.id === tabID);
					const data = (tab && tab.data) || {};
					itemID = data.itemID || null;
					attachmentID = attachmentID || data.attachmentID || null;
				}
				catch (e) { /* ignore */ }
			}
			let item = itemID ? Zotero.Items.get(itemID) : null;
			if ((!item || !item.isRegularItem()) && attachmentID) {
				const att = Zotero.Items.get(attachmentID);
				if (att && att.parentItem) item = att.parentItem;
			}
			log('ensureReaderPane tab=' + tabID + ' itemID=' + itemID
				+ ' attachmentID=' + attachmentID + ' -> item=' + (item ? item.id : 'null'));

			// split layout: [browser | resizer | pane]
			container.style.display = 'flex';
			container.style.flexDirection = 'row';
			container.style.position = 'relative';
			browser.style.flex = '1 1 auto';
			browser.setAttribute('flex', '1');

			const resizer = h(window.document, 'div', 'mdn-resizer');
			const pane = h(window.document, 'div', 'mdn-reader-pane');
			const width = Math.min(70, Math.max(20, getPrefInt('readerPaneWidth', 40)));
			pane.style.width = width + '%';
			container.appendChild(resizer);
			container.appendChild(pane);

			const inst = createInstance({
				container: pane,
				doc: window.document,
				win: window,
				kind: 'reader',
				tabID
			});
			inst.pane = pane;
			inst.browser = browser;
			inst.resizer = resizer;
			inst.refresh = async () => refreshNotes(inst);
			readerPanes.set(tabID, inst);

			// drag to resize.
			// Two Zotero-specific traps handled here:
			//  1. Zotero's window-level dragDropManager mousedown listener starts a
			//     native drag session and swallows the gesture -> listen in CAPTURE
			//     phase and stopPropagation.
			//  2. While the pointer is over the PDF <browser>, mousemove/mouseup go
			//     to the reader document and never reach this window -> cover the
			//     tab with a transparent iframe shield for the duration of the drag.
			const overlay = h(window.document, 'iframe', 'mdn-drag-overlay');
			overlay.style.display = 'none';
			container.appendChild(overlay);
			inst.overlay = overlay;
			resizer.addEventListener('mousedown', (e) => {
				if (e.button !== 0) return;
				e.preventDefault();
				e.stopPropagation();
				const startX = e.screenX;
				const startW = pane.getBoundingClientRect().width;
				const total = container.getBoundingClientRect().width || 1;
				log('resizer drag start w=' + Math.round(startW) + ' total=' + Math.round(total));
				overlay.style.display = 'block';
				resizer.classList.add('active');
				const move = (ev) => {
					ev.preventDefault();
					const w = startW + (startX - ev.screenX);
					const pct = Math.round(Math.min(70, Math.max(20, (w / total) * 100)));
					pane.style.width = pct + '%';
				};
				const up = () => {
					window.removeEventListener('mousemove', move, true);
					window.removeEventListener('mouseup', up, true);
					overlay.style.display = 'none';
					resizer.classList.remove('active');
					let pct = getPrefInt('readerPaneWidth', 40);
					try {
						pct = Math.round(parseFloat(pane.style.width)) || pct;
						Services.prefs.setIntPref(prefName('readerPaneWidth'), pct);
					}
					catch (err) { /* ignore */ }
					log('resizer drag end width=' + pct + '%');
					updateReaderLayout(tabID);
				};
				window.addEventListener('mousemove', move, true);
				window.addEventListener('mouseup', up, true);
			}, true);

			if (item) {
				inst.item = item;
				await refreshNotes(inst);
			}
			else {
				showEmpty(inst);
			}
			closedPanes.delete(tabID);
			updateReopenBtn();
			updateReaderLayout(tabID);
			log('reader pane ready tab=' + tabID);
		}
		catch (e) {
			logError('ensureReaderPane failed', e);
		}
	}

	function updateReaderLayout(tabID) {
		try {
			const r = Zotero.Reader.getByTabID(tabID);
			if (r && r._updateLayout) r._updateLayout();
		}
		catch (e) { /* ignore */ }
	}

	function closeReaderPane(tabID, allowReopen) {
		const inst = readerPanes.get(tabID);
		if (inst) {
			if (inst.dirty) saveNote(inst).catch(() => { });
			destroyInstance(inst);
			readerPanes.delete(tabID);
		}
		const container = window.document.getElementById(tabID);
		if (!container) return;
		const pane = container.querySelector('.mdn-reader-pane');
		const resizer = container.querySelector('.mdn-resizer');
		const overlay = container.querySelector('.mdn-drag-overlay');
		if (pane) pane.remove();
		if (resizer) resizer.remove();
		if (overlay) overlay.remove();
		const browser = container.querySelector('browser.reader');
		if (browser) browser.style.flex = '';
		if (allowReopen) {
			// the user closed the pane on purpose: remember it so tab 'select'
			// notifications do not rebuild it, and surface the reopen button
			closedPanes.add(tabID);
			updateReopenBtn();
		}
	}

	/* ---------------- reopen-button in the tab bar ---------------- */

	/* Icon-only toolbarbutton in the window's tab bar row (next to the sync
	 * button), shown while the selected reader tab's note pane is closed.
	 * A plain text chip overlaying the reader area used to sit here: it
	 * overlapped the custom titlebar's drag strip, so double-clicking it
	 * maximized/restored the main window. */
	function ensureReopenBtn() {
		const doc = window.document;
		let btn = doc.getElementById('mdn-tb-reopen');
		if (btn) return btn;
		const bar = doc.getElementById('zotero-tabs-toolbar');
		if (!bar) return null;
		btn = doc.createElementNS(XUL_NS, 'toolbarbutton');
		btn.id = 'mdn-tb-reopen';
		btn.className = 'zotero-tb-button';
		btn.setAttribute('tooltiptext', STR.showPane);
		// stop the titlebar's dblclick = maximize/restore and drag gestures
		btn.addEventListener('dblclick', (e) => {
			e.preventDefault();
			e.stopPropagation();
		});
		btn.addEventListener('mousedown', (e) => e.stopPropagation());
		btn.addEventListener('command', () => {
			try {
				const sel = window.Zotero_Tabs && window.Zotero_Tabs.selectedID;
				if (!sel || !closedPanes.has(sel)) return;
				closedPanes.delete(sel);
				updateReopenBtn();
				ensureReaderPane(sel);
			}
			catch (e) { logError('reopen command failed', e); }
		});
		const sync = doc.getElementById('zotero-tb-sync');
		if (sync && sync.parentNode === bar) bar.insertBefore(btn, sync);
		else bar.appendChild(btn);
		return btn;
	}

	function updateReopenBtn() {
		try {
			const btn = ensureReopenBtn();
			if (!btn) return;
			let show = false;
			const tabs = (window.Zotero_Tabs && window.Zotero_Tabs._tabs) || [];
			const sel = window.Zotero_Tabs && window.Zotero_Tabs.selectedID;
			const tab = tabs.find((x) => x.id === sel);
			show = !!(tab && String(tab.type).startsWith('reader') && closedPanes.has(sel));
			btn.hidden = !show;
		}
		catch (e) { /* button is cosmetic; never break tab handling */ }
	}

	function setupTabObserver() {
		if (tabNotifierID) return;
		tabNotifierID = Zotero.Notifier.registerObserver({
			notify: async (event, type, ids, extraData) => {
				if (type !== 'tab') return;
				log('tab event ' + event + ' ids=' + JSON.stringify(ids)
					+ ' extra=' + JSON.stringify(extraData || {}).slice(0, 200));
				for (const tabID of ids) {
					if (event === 'close') {
						// 'close' carries no type info; clean up unconditionally (no-op for library tabs)
						closedPanes.delete(tabID);
						closeReaderPane(tabID, false);
						updateReopenBtn();
						continue;
					}
					const info = extraData && extraData[tabID];
					const t = String((info && info.type) || '');
					if (!t.startsWith('reader')) continue;
					if (event === 'add' || event === 'load' || event === 'select') {
						// respect a pane the user closed: only the tab-bar button
						// brings it back
						if (closedPanes.has(tabID)) {
							updateReopenBtn();
							continue;
						}
						ensureReaderPane(tabID);
					}
				}
				if (event === 'select') updateReopenBtn();
			}
		}, ['tab'], 'mdnotes', 40);
		// tabs that were already open when the plugin started
		try {
			const tabs = (window.Zotero_Tabs && window.Zotero_Tabs._tabs) || [];
			for (const tab of tabs) {
				if (String(tab.type).startsWith('reader')) {
					ensureReaderPane(tab.id);
				}
			}
		}
		catch (e) { /* ignore */ }
	}

	/* ---------------- section hooks ---------------- */

	const hooks = {
		init(props) {
			const inst = createInstance({
				container: props.body,
				doc: props.doc,
				win: props.doc.defaultView,
				kind: 'section',
				// props.refresh re-renders the section shell; our own list reload is
				// refreshNotes, which the Notifier observer and buttons call directly
				refresh: async () => refreshNotes(inst)
			});
			inst.item = props.item;
			log('section init item=' + (props.item ? props.item.id : 'null'));
		},

		destroy(props) {
			const inst = instances.get(props.body);
			observedBodies.delete(props.body);
			if (!inst) return;
			destroyInstance(inst);
		},

		itemChange(props) {
			const inst = getInstance(props.body);
			if (!inst) return;
			inst.doc = props.doc;
			inst.win = props.doc.defaultView;
			inst.item = props.item;
			let enabled = !!(props.item && props.item.isRegularItem && props.item.isRegularItem());
			if (!enabled && props.item && props.item.isAttachment && props.item.isAttachment()) {
				// also enable for .md attachments (linked or imported)
				try {
					enabled = /\.md$/i.test(props.item.getField('path') || props.item.attachmentPath || '');
				}
				catch (e) { enabled = false; }
			}
			props.setEnabled(enabled);
		},

		render(props) {
			const inst = getInstance(props.body);
			if (!inst) return;
			const itemChanged = !inst.loadedItemID || inst.loadedItemID !== (props.item && props.item.id);
			inst.doc = props.doc;
			inst.win = props.doc.defaultView;
			ensureEls(inst);
			applyFontPrefs(inst);
			if (itemChanged) {
				inst.loadedItemID = props.item ? props.item.id : null;
				inst.current = inst.currentByItem.get(inst.loadedItemID) || null;
				inst.dirty = false;
				inst.externalChanged = false;
				inst.needLoad = true;
				if (inst.current) {
					showPane(inst, 'view');
					inst.els.title.textContent = PathUtils.filename(inst.current);
					inst.els.preview.innerHTML = '';
				}
				else {
					showPane(inst, 'view');
					inst.els.title.textContent = STR.loading;
				}
			}
		},

		async asyncRender(props) {
			const inst = getInstance(props.body);
			if (!inst || inst.disposed || !props.item) return;
			inst.item = props.item;
			await refreshNotes(inst);
			// the chat panel follows the item switches too
			if (inst.chatMode && window.MDNotesChat) window.MDNotesChat.onItemChanged(inst);
		},

		async toggle(props) {
			const inst = getInstance(props.body);
			if (!inst) return;
			const collapsible = props.body.querySelector('collapsible-section');
			if (collapsible && collapsible.open) {
				await checkExternal(inst);
			}
		},

		async newNote(props) {
			const inst = getInstance(props.body);
			if (!inst) return;
			try {
				await createAndOpen(inst);
			}
			catch (e) {
				Zotero.logError('[SideMark] ' + e);
			}
		},

		async attach(props) {
			const inst = getInstance(props.body);
			if (!inst || !inst.item) return;
			try {
				const path = await pickMarkdownFile(inst.win);
				if (path) {
					await attachNote(inst.item, path);
					await inst.refresh();
				}
			}
			catch (e) {
				Zotero.logError('[SideMark] ' + e);
			}
		},

		async refreshList(props) {
			const inst = getInstance(props.body);
			if (!inst) return;
			await inst.refresh();
		}
	};

	function init() {
		if (inited) return;
		inited = true;
		setupTabObserver();
	}

	window.MDNotesCore = Object.assign({
		onWindowLoaded: init, // NOT named `init`: hooks.init must not shadow it
		// renderer.js routes its diagnostics through here into the debug log
		_log: (msg, err) => { if (err) logError(msg, err); else log(msg); },
		getFolder,
		renderTemplate,
		ensureReaderPane,
		closeReaderPane,
		// internals used by ai.js
		_attachNote: attachNote,
		_setStatus: (inst, msg) => updateStatus(inst, msg),
		_openNote: (inst, ref) => openNote(inst, ref),
		// chat mode switching (content/chat.js drives it)
		_setChatMode: setChatMode
	}, hooks);

	/* one-shot mermaid pipeline self-test, 5s after window load: exercises
	 * iframe host page -> mermaid -> render -> SVG inject step by step so the
	 * debug log pinpoints exactly where the chain breaks on this platform */
	async function mermaidSelfTest() {
		const tag = (m) => log('[selftest] ' + m);
		try {
			tag('zotero=' + Zotero.version + ' ua=' + navigator.userAgent);
			tag('doc=' + document.contentType + '/' + document.compatMode
				+ ' hasBody=' + !!document.body);
			const MR = window.MDNotesRenderer;
			if (!MR || !MR.ensureMermaidFrame) { tag('renderer/frame hook MISSING'); return; }
			const frame = await MR.ensureMermaidFrame();
			const mw = frame.contentWindow;
			tag('ensureMermaidFrame ok, mermaid=' + typeof (mw && mw.mermaid));
			const res = await mw.mermaid.render('mdnSelfTest', 'graph TD;A[Start]-->B[End];');
			const svg = res && res.svg;
			tag('mermaid.render ok, svg length=' + (svg ? svg.length : 0));
			const holder = document.createElementNS('http://www.w3.org/1999/xhtml', 'div');
			(document.body || document.documentElement).appendChild(holder);
			MR.setHTML(holder, svg || '');
			const el = holder.querySelector('svg');
			const r = el && el.getBoundingClientRect();
			tag('svg injected=' + !!el
				+ ' size=' + (r ? Math.round(r.width) + 'x' + Math.round(r.height) : 'n/a'));
			holder.remove();
			// keep the cached frame: real renders reuse it via ensureMermaidFrame
			tag('SELFTEST DONE');
		}
		catch (e) {
			log('[selftest] FAILED: ' + (e && e.message || e)
				+ (e && e.stack ? ' | ' + String(e.stack).split('\n').slice(0, 4).join(' ~ ') : ''));
		}
	}
	setTimeout(() => { try { mermaidSelfTest(); } catch (e) { /* never throw at startup */ } }, 12000);
})();
